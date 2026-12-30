//! Isolated browser experiment. Each endpoint has a real GGRS session.
//! Only the packet queues are simulated. The WebRTC test runs separately.
mod transport;

use bloodsport_netcode::{Driver, Machine};
use ggrs::{Message, NonBlockingSocket};
use std::{cell::RefCell, rc::Rc};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub fn round_trips(machine: &Machine, count: u32) -> Result<(), JsValue> {
    for _ in 0..count {
        let checkpoint = machine.save(0)?;
        machine.load(0, &checkpoint)?;
    }
    Ok(())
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

// Validate JS numbers before narrowing across the WebAssembly boundary.
fn integer(value: JsValue) -> Result<u16, JsValue> {
    match value.as_f64() {
        Some(n) if n == (n as u16) as f64 => Ok(n as u16),
        _ => Err("Expected an unsigned 16-bit integer".into()),
    }
}

#[wasm_bindgen]
pub struct Pair {
    peers: [Driver<usize>; 2],
    link: Link,
}

#[wasm_bindgen]
impl Pair {
    #[wasm_bindgen(constructor)]
    pub fn new(limit: JsValue, left: Machine, right: Machine) -> Result<Pair, JsValue> {
        let limit = usize::from(integer(limit)?);
        let link = Link::default();
        let peers = [
            Driver::new(0, 1, Socket(0, link.clone()), left, limit)?,
            Driver::new(1, 0, Socket(1, link.clone()), right, limit)?,
        ];
        let mut pair = Pair { peers, link };
        for _ in 0..100 {
            let mut ready = true;
            for seat in 0..2 {
                pair.deliver(seat, false);
                ready &= pair.peers[seat].poll()?;
            }
            if ready {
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
        self.peers[seat].frame()
    }

    pub fn step(&mut self, seat: usize, mask: JsValue) -> Result<js_sys::Array, JsValue> {
        self.peers[seat].step(integer(mask)?)
    }
}
