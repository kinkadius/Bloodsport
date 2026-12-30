//! Isolated browser experiment. Each endpoint has a real GGRS session.
//! Only the packet queues are simulated. The WebRTC test runs separately.
mod transport;

use ggrs::{
    Config, GgrsError, GgrsEvent, GgrsRequest, InputPredictor, InputStatus, Message,
    NonBlockingSocket, P2PSession, PlayerType, SessionBuilder, SessionState,
};
use std::{cell::RefCell, rc::Rc};
use wasm_bindgen::prelude::*;

struct Game;
impl Config for Game {
    type Input = u16;
    type InputPredictor = Self;
    type State = Vec<i32>;
    type Address = usize;
}

impl InputPredictor<u16> for Game {
    fn predict(previous: u16) -> u16 {
        // Focus loss is an edge, never a held button.
        previous & !1024
    }
}

#[wasm_bindgen]
extern "C" {
    pub type Machine;
    #[wasm_bindgen(method)]
    fn save(this: &Machine, frame: i32) -> Vec<i32>;
    #[wasm_bindgen(method)]
    fn load(this: &Machine, frame: i32, words: &[i32]);
    #[wasm_bindgen(method)]
    fn advance(this: &Machine, p1: u16, p2: u16, predicted: bool);
}

// Use the same generated bindings as real saves/loads, without the scheduler.
#[wasm_bindgen]
pub fn round_trips(machine: &Machine, count: u32) {
    for _ in 0..count {
        let checkpoint = machine.save(0);
        machine.load(0, &checkpoint);
    }
}

#[derive(Default)]
struct Mailbox {
    pending: Vec<Message>,
    ready: Vec<Message>,
}

type Link = Rc<RefCell<[Mailbox; 2]>>;
struct Socket(usize, Link);

impl NonBlockingSocket<usize> for Socket {
    fn send_to(&mut self, msg: &Message, addr: &usize) {
        self.1.borrow_mut()[*addr].pending.push(msg.clone());
    }

    fn receive_all_messages(&mut self) -> Vec<(usize, Message)> {
        self.1.borrow_mut()[self.0]
            .ready
            .drain(..)
            .map(|msg| (1 - self.0, msg))
            .collect()
    }
}

fn session(seat: usize, link: &Link, limit: usize) -> Result<P2PSession<Game>, GgrsError> {
    SessionBuilder::<Game>::new()
        .with_num_players(2)?
        .with_fps(60)?
        .with_input_delay(0)
        // GGRS counts from the last confirmed input, inclusively, after startup.
        .with_max_prediction_window(limit + 1)
        .add_player(PlayerType::Local, seat)?
        .add_player(PlayerType::Remote(1 - seat), 1 - seat)?
        .start_p2p_session(Socket(seat, link.clone()))
}

#[wasm_bindgen]
pub struct Pair {
    peers: [P2PSession<Game>; 2],
    link: Link,
}

fn error(e: GgrsError) -> JsValue {
    js_sys::Error::new(&e.to_string()).into()
}

#[wasm_bindgen]
impl Pair {
    #[wasm_bindgen(constructor)]
    pub fn new(limit: usize) -> Result<Pair, JsValue> {
        let link = Link::default();
        let peers = [
            session(0, &link, limit).map_err(error)?,
            session(1, &link, limit).map_err(error)?,
        ];
        let mut pair = Pair { peers, link };
        for _ in 0..100 {
            for seat in 0..2 {
                pair.deliver(seat, false);
                pair.peers[seat].poll_remote_clients();
            }
            if pair
                .peers
                .iter()
                .all(|p| p.current_state() == SessionState::Running)
            {
                return Ok(pair);
            }
        }
        Err("GGRS synchronization failed".into())
    }

    // Lose the entire send for one tick, not just a potential acknowledgement.
    pub fn discard(&self, seat: usize) -> usize {
        let mut link = self.link.borrow_mut();
        let pending = &mut link[seat].pending;
        let count = pending.len();
        pending.clear();
        count
    }

    // Freeze the inbox before either peer advances, avoiding a seat-order advantage.
    pub fn deliver(&self, seat: usize, impair: bool) -> usize {
        let mut link = self.link.borrow_mut();
        let Mailbox { pending, ready } = &mut link[seat];
        let count = pending.len();
        if impair && count >= 2 {
            pending.reverse();
            pending.push(pending[0].clone());
        }
        ready.append(pending);
        count
    }

    pub fn frame(&self, seat: usize) -> i32 {
        self.peers[seat].current_frame()
    }

    pub fn step(&mut self, seat: usize, mask: u16, machine: &Machine) -> Result<i32, JsValue> {
        let peer = &mut self.peers[seat];
        peer.add_local_input(seat, mask).map_err(error)?;
        let requests = peer.advance_frame().map_err(error)?;
        for event in peer.events() {
            if matches!(
                event,
                GgrsEvent::Disconnected { .. } | GgrsEvent::DesyncDetected { .. }
            ) {
                return Err("GGRS session failed".into());
            }
        }
        for request in requests {
            match request {
                GgrsRequest::SaveGameState { cell, frame } => {
                    cell.save(frame, Some(machine.save(frame)), None);
                }
                GgrsRequest::LoadGameState { cell, frame } => {
                    let words = cell.data().ok_or("Missing checkpoint")?;
                    machine.load(frame, &words);
                }
                GgrsRequest::AdvanceFrame { inputs } => {
                    let (a, b) = (inputs[0], inputs[1]);
                    if a.1 == InputStatus::Disconnected || b.1 == InputStatus::Disconnected {
                        return Err("Disconnected input".into());
                    }
                    machine.advance(a.0, b.0, inputs[1 - seat].1 == InputStatus::Predicted);
                }
            }
        }
        // A poll alone can report received inputs before their correction ran.
        Ok(peer.confirmed_frame().min(peer.current_frame() - 1))
    }
}
