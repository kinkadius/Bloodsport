//! Test-only WebRTC endpoint. The harness controls the two seats and the clock.
use js_sys::{Array, Uint8Array};
use matchbox_socket::{Error, PeerId, RtcIceServerConfig, WebRtcSocket};
use std::{cell::Cell, rc::Rc};
use wasm_bindgen::prelude::*;
use wasm_bindgen_futures::spawn_local;

#[wasm_bindgen]
pub struct TransportProbe {
    socket: WebRtcSocket,
    peer: Option<PeerId>,
    connection_failed: Rc<Cell<bool>>,
}

#[wasm_bindgen]
impl TransportProbe {
    #[wasm_bindgen(constructor)]
    pub fn new(port: u16) -> Self {
        let (socket, drive) = WebRtcSocket::builder(format!("ws://127.0.0.1:{port}/probe?next=2"))
            .ice_server(RtcIceServerConfig {
                urls: vec![],
                username: None,
                credential: None,
            })
            .reconnect_attempts(Some(1))
            .add_unreliable_channel()
            .add_reliable_channel()
            .build();
        let connection_failed = Rc::new(Cell::new(false));
        let failed = connection_failed.clone();
        spawn_local(async move {
            failed.set(matches!(drive.await, Err(Error::ConnectionFailed(_))));
        });
        Self {
            socket,
            peer: None,
            connection_failed,
        }
    }

    pub fn connection_failed(&self) -> bool {
        self.connection_failed.get()
    }

    pub fn ready(&mut self) -> Result<bool, JsError> {
        self.socket
            .try_update_peers()
            .map_err(|_| JsError::new("socket closed"))?;
        let mut peers = self.socket.connected_peers();
        let Some(peer) = peers.next() else {
            return Ok(false);
        };
        if peers.next().is_some() || self.peer.is_some_and(|id| id != peer) {
            return Err(JsError::new("unexpected peer"));
        }
        self.peer = Some(peer);
        Ok(true)
    }

    pub fn send(&mut self, control: bool, packet: Vec<u8>) -> Result<(), JsError> {
        let peer = self.peer.ok_or_else(|| JsError::new("no peer"))?;
        self.socket
            .channel_mut(usize::from(control))
            .try_send(packet.into(), peer)
            .map_err(|_| JsError::new("send failed"))
    }

    pub fn receive(&mut self, control: bool) -> Result<Array, JsError> {
        let packets = Array::new();
        for (source, packet) in self.socket.channel_mut(usize::from(control)).receive() {
            if Some(source) != self.peer {
                return Err(JsError::new("unexpected sender"));
            }
            packets.push(&Uint8Array::from(packet.as_ref()));
        }
        Ok(packets)
    }
}
