mod characteristic_utils;
mod error;
mod peripheral_manager;
mod win_event_handler;
mod win_utils;

use self::peripheral_manager::PeripheralManager;
use super::PeripheralImpl;
use crate::error::Error;
use crate::gatt::peripheral_event::PeripheralEvent;
use crate::gatt::service::Service;
use async_trait::async_trait;
use tokio::sync::mpsc::Sender;
use uuid::Uuid;
use windows::Devices::Bluetooth::GenericAttributeProfile::GattCommunicationStatus;

// Một khách vừa rời không làm gián đoạn thông báo tới các khách khác.
fn check_subscribers(results: impl Iterator<Item = windows::core::Result<GattCommunicationStatus>>) {
    for result in results {
        match result {
            Ok(GattCommunicationStatus::Success) => {}
            Ok(status) => log::warn!("NotifyValueAsync: subscriber status {}", status.0),
            Err(e) => log::warn!("NotifyValueAsync: subscriber result {e:?}"),
        }
    }
}

#[test]
fn departing_subscriber_does_not_interrupt_others() {
    let mut seen = 0;
    check_subscribers([GattCommunicationStatus::Unreachable, GattCommunicationStatus::Success]
        .into_iter().map(|status| { seen += 1; Ok(status) }));
    assert_eq!(seen, 2);
}

pub struct Peripheral {
    peripheral_manager: PeripheralManager,
}

impl Peripheral {
    /// StudyDocs: gọi NotifyValueAsync ngay (giữ đúng thứ tự gọi), rồi chờ riêng
    pub fn start_update(
        &self,
        characteristic: Uuid,
        value: Vec<u8>,
    ) -> Result<impl std::future::Future<Output = Result<(), Error>> + Send, Error> {
        let op = self.peripheral_manager.start_update(characteristic, value)?;
        Ok(async move {
            let results = op.await?;
            check_subscribers((0..results.Size()?).map(|i| results.GetAt(i)?.Status()));
            Ok(())
        })
    }
}

#[async_trait]
impl PeripheralImpl for Peripheral {
    type Peripheral = Self;

    async fn new(sender_tx: Sender<PeripheralEvent>) -> Result<Self, Error> {
        Ok(Self {
            peripheral_manager: PeripheralManager::new(sender_tx).await,
        })
    }

    async fn is_powered(&mut self) -> Result<bool, Error> {
        Ok(self.peripheral_manager.is_powered().await?)
    }

    async fn start_advertising(&mut self, name: &str, uuids: &[Uuid]) -> Result<(), Error> {
        if let Err(err) = self.peripheral_manager.start_advertising(name, uuids).await {
            return Err(Error::from(err));
        }
        Ok(())
    }

    async fn stop_advertising(&mut self) -> Result<(), Error> {
        if let Err(err) = self.peripheral_manager.stop_advertising().await {
            return Err(Error::from(err));
        }
        Ok(())
    }

    async fn is_advertising(&mut self) -> Result<bool, Error> {
        Ok(self.peripheral_manager.is_advertising().await?)
    }

    async fn add_service(&mut self, service: &Service) -> Result<(), Error> {
        if let Err(err) = self.peripheral_manager.add_service(service).await {
            return Err(Error::from(err));
        }
        Ok(())
    }

    async fn update_characteristic(
        &mut self,
        characteristic: Uuid,
        value: Vec<u8>,
    ) -> Result<(), Error> {
        self.start_update(characteristic, value)?.await
    }
}
