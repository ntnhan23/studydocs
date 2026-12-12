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
            use windows::Devices::Bluetooth::GenericAttributeProfile::GattCommunicationStatus;
            let results = op.await?;
            for i in 0..results.Size()? {
                let status = results.GetAt(i)?.Status()?;
                if status != GattCommunicationStatus::Success {
                    return Err(Error::from_string(format!("NotifyValueAsync: {}", status.0), crate::error::ErrorType::Windows));
                }
            }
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
