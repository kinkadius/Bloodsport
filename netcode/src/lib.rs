//! One GGRS scheduler per local Blood instance. The caller supplies the socket,
//! agreed seat and host machine. No WebRTC, clock or gameplay logic lives here.
use ggrs::{
    Config, GgrsError, GgrsEvent, GgrsRequest, InputPredictor, InputStatus, NonBlockingSocket,
    P2PSession, PlayerType, SessionBuilder, SessionState,
};
use std::{fmt::Debug, hash::Hash, marker::PhantomData};
use wasm_bindgen::prelude::*;

struct Game<A>(PhantomData<A>);

impl<A: 'static + Clone + Eq + Hash + Debug> Config for Game<A> {
    type Input = u16;
    type InputPredictor = Self;
    type State = Vec<i32>;
    type Address = A;
}

impl<A> InputPredictor<u16> for Game<A> {
    fn predict(previous: u16) -> u16 {
        previous & !1024 // Never predict another interruption.
    }
}

#[wasm_bindgen]
extern "C" {
    pub type Machine;

    #[wasm_bindgen(method, catch)]
    pub fn save(this: &Machine, frame: i32) -> Result<Vec<i32>, JsValue>;
    #[wasm_bindgen(method, catch)]
    pub fn load(this: &Machine, frame: i32, words: &[i32]) -> Result<(), JsValue>;
    #[wasm_bindgen(method, catch)]
    fn advance(this: &Machine, p1: u16, p2: u16, predicted: bool) -> Result<(), JsValue>;
    #[wasm_bindgen(method, catch)]
    fn capacity(this: &Machine) -> Result<i32, JsValue>;
    #[wasm_bindgen(method, catch)]
    fn frame(this: &Machine) -> Result<i32, JsValue>;
    #[wasm_bindgen(method, catch, js_name = currentChecksum)]
    fn current_checksum(this: &Machine) -> Result<u32, JsValue>;
    #[wasm_bindgen(method, catch)]
    fn confirm(this: &Machine, through: i32) -> Result<js_sys::Array, JsValue>;
}

fn error(e: GgrsError) -> JsValue {
    js_sys::Error::new(&e.to_string()).into()
}

pub struct Driver<A: 'static + Clone + Eq + Hash + Debug> {
    session: P2PSession<Game<A>>,
    machine: Machine,
    seat: usize,
    limit: i32,
    pending: Option<u16>,
    failed: bool,
}

impl<A: 'static + Clone + Eq + Hash + Debug> Driver<A> {
    pub fn new(
        seat: usize,
        remote: A,
        socket: impl NonBlockingSocket<A> + 'static,
        machine: Machine,
        limit: usize,
    ) -> Result<Self, JsValue> {
        // Bound this driver to the exercised range. GGRS also needs queue
        // space for retained inputs and asymmetric bursts after a stall.
        if seat > 1 || !(1..=12).contains(&limit) || machine.frame()? != 0 {
            return Err("Invalid seat, prediction limit or initial frame".into());
        }
        // Recovery can append a new row before sealing the corrected prefix.
        if machine.capacity()? <= limit as i32 {
            return Err("Rollback capacity must exceed the prediction limit".into());
        }
        let session = SessionBuilder::<Game<A>>::new()
            .with_num_players(2)
            .map_err(error)?
            .with_fps(60)
            .map_err(error)?
            .with_input_delay(0)
            .with_max_prediction_window(limit + 1)
            .add_player(PlayerType::Local, seat)
            .map_err(error)?
            .add_player(PlayerType::Remote(remote), 1 - seat)
            .map_err(error)?
            .start_p2p_session(socket)
            .map_err(error)?;
        Ok(Self {
            session,
            machine,
            seat,
            limit: limit as i32,
            pending: None,
            failed: false,
        })
    }

    pub fn frame(&self) -> i32 {
        self.session.current_frame()
    }

    fn check_session(&mut self) -> Result<(), JsValue> {
        for event in self.session.events() {
            if matches!(
                event,
                GgrsEvent::Disconnected { .. } | GgrsEvent::DesyncDetected { .. }
            ) {
                self.failed = true;
                return Err("GGRS disconnected or desynchronized".into());
            }
        }
        Ok(())
    }

    /// Drive synchronization or service an idle socket. Polling never confirms
    /// gameplay, even if the last missing input has arrived.
    pub fn poll(&mut self) -> Result<bool, JsValue> {
        if self.failed {
            return Err("Discard failed session".into());
        }
        self.session.poll_remote_clients();
        self.check_session()?;
        Ok(self.session.current_state() == SessionState::Running)
    }

    /// Returns only newly confirmed rows. Compare frame() before and after:
    /// a stall can still return corrections. On error discard the whole session.
    pub fn step(&mut self, sample: u16) -> Result<js_sys::Array, JsValue> {
        if !self.poll()? {
            return Err("Synchronize before stepping".into());
        }
        let result = self.advance(sample);
        self.failed = result.is_err();
        result
    }

    fn advance(&mut self, sample: u16) -> Result<js_sys::Array, JsValue> {
        let before = self.frame();
        // GGRS can register a sample even if the frame stalls. Never replace
        // it with a later device reading (especially a transient press).
        let mask = *self.pending.get_or_insert(sample);
        if mask & !0x7c3f != 0 || mask & 3 == 3 || mask & 12 == 12 {
            return Err("Expected a cleaned human input mask".into());
        }
        // GGRS 0.13 counts one extra frame before the first confirmation.
        if before >= self.limit && self.session.confirmed_frame() < 0 {
            return Ok(js_sys::Array::new());
        }
        self.session
            .add_local_input(self.seat, mask)
            .map_err(error)?;
        let requests = self.session.advance_frame().map_err(error)?;
        self.check_session()?;
        for request in requests {
            match request {
                GgrsRequest::SaveGameState { cell, frame } => {
                    let words = self.machine.save(frame)?;
                    let checksum = self.machine.current_checksum()?;
                    cell.save(frame, Some(words), Some(checksum.into()));
                }
                GgrsRequest::LoadGameState { cell, frame } => {
                    let words = cell.data().ok_or("Missing checkpoint")?;
                    self.machine.load(frame, &words)?;
                }
                GgrsRequest::AdvanceFrame { inputs } => {
                    let (a, b) = (inputs[0], inputs[1]);
                    if a.1 == InputStatus::Disconnected || b.1 == InputStatus::Disconnected {
                        return Err("Disconnected input".into());
                    }
                    let predicted = inputs[1 - self.seat].1 == InputStatus::Predicted;
                    self.machine.advance(a.0, b.0, predicted)?;
                }
            }
        }
        if self.machine.frame()? != self.frame() {
            return Err("GGRS and host frame mismatch".into());
        }
        if self.frame() != before {
            self.pending = None;
        }
        self.machine
            .confirm(self.session.confirmed_frame().min(self.frame() - 1))
    }
}
