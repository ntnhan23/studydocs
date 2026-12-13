mod characteristic_utils;
pub mod error;
mod mac_extensions;
mod mac_utils;
pub mod peripheral_delegate;
mod peripheral_manager;
mod queue;

use crate::gatt::peripheral_event::MacState;
use crate::{
    error::{Error, ErrorType},
    gatt::{peripheral_event::PeripheralEvent, service::Service},
};
use async_trait::async_trait;
use peripheral_manager::{is_authorized, run_peripheral_thread, ManagerEvent};
use tokio::sync::{mpsc::Sender, oneshot, watch};
use uuid::Uuid;

use super::PeripheralImpl;

pub struct Peripheral {
    manager_tx: Sender<ManagerEvent>,
    pub state: watch::Receiver<MacState>,
    pub limit: watch::Receiver<usize>,
    pub beacon: watch::Sender<Option<(Uuid, Vec<u8>)>>,
    shutdown: Option<oneshot::Sender<()>>,
    thread: Option<std::thread::JoinHandle<()>>,
}

impl Peripheral {
    // btleplug quy cả trạng thái từ chối quyền thành Unknown.
    pub fn permission_denied() -> bool {
        !is_authorized()
    }
}

impl Drop for Peripheral {
    fn drop(&mut self) {
        self.shutdown.take();
        if let Some(thread) = self.thread.take() {
            if thread.join().is_err() {
                log::error!("CoreBluetooth manager panicked");
            }
        }
    }
}

#[async_trait]
impl PeripheralImpl for Peripheral {
    type Peripheral = Self;

    async fn new(sender_tx: Sender<PeripheralEvent>) -> Result<Self, Error> {
        if !is_authorized() {
            return Err(Error::from_type(ErrorType::PermissionDenied));
        }
        let (manager_tx, manager_rx) = tokio::sync::mpsc::channel(256);
        let (states, state) = watch::channel(MacState::Pending);
        let (limits, limit) = watch::channel(20);
        let (shutdown, done) = oneshot::channel();
        let (beacon, snapshot) = watch::channel(None);
        let thread = run_peripheral_thread(sender_tx, manager_rx, states, limits, snapshot, done)
            .map_err(|e| Error::from_string(e.to_string(), ErrorType::CoreBluetooth))?;
        Ok(Peripheral {
            manager_tx,
            state,
            limit,
            beacon,
            shutdown: Some(shutdown),
            thread: Some(thread),
        })
    }

    async fn is_powered(&mut self) -> Result<bool, Error> {
        let (responder, responder_rx) = oneshot::channel();
        self.manager_tx
            .send(ManagerEvent::IsPowered { responder })
            .await?;
        return responder_rx.await?;
    }

    async fn is_advertising(&mut self) -> Result<bool, Error> {
        let (responder, responder_rx) = oneshot::channel();
        self.manager_tx
            .send(ManagerEvent::IsAdvertising { responder })
            .await?;
        return responder_rx.await?;
    }

    async fn start_advertising(&mut self, name: &str, uuids: &[Uuid]) -> Result<(), Error> {
        let (responder, responder_rx) = oneshot::channel();
        self.manager_tx
            .send(ManagerEvent::StartAdvertising {
                name: name.to_string(),
                uuids: uuids.to_vec(),
                responder,
            })
            .await?;
        return responder_rx.await?;
    }

    async fn stop_advertising(&mut self) -> Result<(), Error> {
        let (responder, responder_rx) = oneshot::channel();
        self.manager_tx
            .send(ManagerEvent::StopAdvertising { responder })
            .await?;
        return responder_rx.await?;
    }

    async fn add_service(&mut self, service: &Service) -> Result<(), Error> {
        let (responder, responder_rx) = oneshot::channel();
        self.manager_tx
            .send(ManagerEvent::AddService {
                service: service.clone(),
                responder,
            })
            .await?;
        return responder_rx.await?;
    }

    async fn update_characteristic(
        &mut self,
        characteristic: Uuid,
        value: Vec<u8>,
    ) -> Result<(), Error> {
        let (responder, responder_rx) = oneshot::channel();
        self.manager_tx
            .send(ManagerEvent::UpdateCharacteristic {
                characteristic,
                value,
                responder,
            })
            .await?;
        return responder_rx.await?;
    }
}
