use super::mac_utils;
use super::peripheral_delegate::PeripheralDelegate;
use super::{characteristic_utils::parse_characteristic, mac_extensions::uuid_to_cbuuid};
use crate::error::{Error, ErrorType};
use crate::gatt::peripheral_event::MacState;
use crate::gatt::peripheral_event::PeripheralEvent;
use crate::gatt::properties::CharacteristicProperty;
use crate::gatt::service::Service;
use objc2::{msg_send_id, DeclaredClass};
use objc2::{rc::Retained, runtime::AnyObject, ClassType};
use objc2_core_bluetooth::{
    CBAdvertisementDataLocalNameKey, CBAdvertisementDataServiceUUIDsKey, CBCharacteristic,
    CBManager, CBManagerAuthorization, CBManagerState, CBMutableCharacteristic, CBMutableService,
    CBPeripheralManager,
};
use objc2_foundation::{NSArray, NSData, NSDictionary, NSString};
use std::collections::HashMap;
use std::ffi::CString;
use std::thread;
use tokio::runtime;
use tokio::sync::mpsc::{self, Receiver, Sender};
use tokio::sync::oneshot;
use tokio::sync::watch;
use uuid::Uuid;

pub(crate) enum ManagerEvent {
    IsPowered {
        responder: oneshot::Sender<Result<bool, Error>>,
    },
    IsAdvertising {
        responder: oneshot::Sender<Result<bool, Error>>,
    },
    StartAdvertising {
        name: String,
        uuids: Vec<Uuid>,
        responder: oneshot::Sender<Result<(), Error>>,
    },
    StopAdvertising {
        responder: oneshot::Sender<Result<(), Error>>,
    },
    AddService {
        service: Service,
        responder: oneshot::Sender<Result<(), Error>>,
    },
    UpdateCharacteristic {
        characteristic: Uuid,
        value: Vec<u8>,
        responder: oneshot::Sender<Result<(), Error>>,
    },
}

// StudyDocs: mỗi lần mở phòng có một manager, kể cả sau khi xin quyền thất bại.
pub fn run_peripheral_thread(
    sender: Sender<PeripheralEvent>,
    mut listener: Receiver<ManagerEvent>,
    state: watch::Sender<MacState>,
    limit: watch::Sender<usize>,
    beacon: watch::Receiver<Option<(Uuid, Vec<u8>)>>,
    mut shutdown: oneshot::Receiver<()>,
) -> std::io::Result<thread::JoinHandle<()>> {
    thread::Builder::new().name("CoreBluetooth".into()).spawn(move || {
        let Ok(runtime) = runtime::Builder::new_current_thread().enable_time().build() else {
            log::error!("Failed to create runtime");
            return;
        };
        objc2::rc::autoreleasepool(|_| runtime.block_on(async move {
            let mut manager = PeripheralManager::new(sender, state, limit, beacon);
            tokio::select! {
                _ = &mut shutdown => {}
                _ = async {
                    while let Some(event) = listener.recv().await {
                        manager.handle_event(event).await;
                    }
                } => {}
            }
            if manager.is_powered() {
                manager.stop_advertising();
                unsafe { manager.cb_peripheral_manager.removeAllServices() };
            }
        }))
    })
}

#[derive(Debug)]
struct PeripheralManager {
    cb_peripheral_manager: Retained<CBPeripheralManager>,
    peripheral_delegate: Retained<PeripheralDelegate>,
    cached_characteristics: HashMap<Uuid, Retained<CBMutableCharacteristic>>,
}

impl PeripheralManager {
    fn new(
        sender_tx: mpsc::Sender<PeripheralEvent>,
        state: watch::Sender<MacState>,
        limit: watch::Sender<usize>,
        beacon: watch::Receiver<Option<(Uuid, Vec<u8>)>>,
    ) -> Self {
        let delegate: Retained<PeripheralDelegate> =
            PeripheralDelegate::new(sender_tx, state, limit, beacon);
        let label: CString = CString::new("CBqueue").unwrap();
        let queue: *mut std::ffi::c_void = unsafe {
            mac_utils::dispatch_queue_create(label.as_ptr(), mac_utils::DISPATCH_QUEUE_SERIAL)
        };
        let queue: *mut AnyObject = queue.cast();
        let peripheral_manager: Retained<CBPeripheralManager> = unsafe {
            msg_send_id![CBPeripheralManager::alloc(), initWithDelegate: &**delegate, queue: queue]
        };

        unsafe { mac_utils::dispatch_release(queue.cast()) };
        Self {
            cb_peripheral_manager: peripheral_manager,
            peripheral_delegate: delegate,
            cached_characteristics: HashMap::new(),
        }
    }

    async fn handle_event(&mut self, event: ManagerEvent) {
        match event {
            ManagerEvent::IsPowered { responder } => {
                let _ = responder.send(Ok(self.is_powered()));
            }
            ManagerEvent::IsAdvertising { responder } => {
                let _ = responder.send(Ok(self.is_advertising()));
            }
            ManagerEvent::StartAdvertising {
                name,
                uuids,
                responder,
            } => {
                let _ = responder.send(self.start_advertising(&name, &uuids).await);
            }
            ManagerEvent::StopAdvertising { responder } => {
                let _ = responder.send(Ok(self.stop_advertising()));
            }
            ManagerEvent::AddService { service, responder } => {
                let _ = responder.send(self.add_service(&service).await);
            }
            ManagerEvent::UpdateCharacteristic {
                characteristic,
                value,
                responder,
            } => {
                let mut responder = responder;
                tokio::select! {
                    _ = responder.closed() => {}
                    result = self.update_characteristic(characteristic, value) => { let _ = responder.send(result); }
                }
            }
        }
    }

    fn is_powered(self: &Self) -> bool {
        unsafe {
            let state = self.cb_peripheral_manager.state();
            state == CBManagerState::PoweredOn
        }
    }

    async fn start_advertising(self: &Self, name: &str, uuids: &[Uuid]) -> Result<(), Error> {
        if self
            .peripheral_delegate
            .is_waiting_for_advertisement_result()
        {
            return Err(Error::from_string(
                "Already in progress".to_string(),
                ErrorType::CoreBluetooth,
            ));
        }

        let mut keys: Vec<&NSString> = vec![];
        let mut objects: Vec<Retained<AnyObject>> = vec![];

        unsafe {
            if let Ok(mut full) = self.peripheral_delegate.ivars().name.lock() {
                *full = name.as_bytes().to_vec();
            }
            keys.push(CBAdvertisementDataLocalNameKey);
            objects.push(Retained::cast(NSString::from_str("SD-Mac")));

            keys.push(CBAdvertisementDataServiceUUIDsKey);
            objects.push(Retained::cast(NSArray::from_vec(
                uuids.iter().map(|u| uuid_to_cbuuid(u.clone())).collect(),
            )));
        }

        let advertising_data: Retained<NSDictionary<NSString, AnyObject>> =
            NSDictionary::from_vec(&keys, objects);

        self.peripheral_delegate
            .ensure_advertisement_started(|| unsafe {
                self.cb_peripheral_manager
                    .startAdvertising(Some(&advertising_data));
            })
            .await
    }

    fn stop_advertising(self: &Self) {
        unsafe {
            self.cb_peripheral_manager.stopAdvertising();
        }
    }

    fn is_advertising(self: &Self) -> bool {
        unsafe { self.cb_peripheral_manager.isAdvertising() }
    }

    async fn update_characteristic(
        &mut self,
        characteristic: Uuid,
        value: Vec<u8>,
    ) -> Result<(), Error> {
        if let Some(char) = self.cached_characteristics.get(&characteristic) {
            let data = NSData::from_vec(value);
            super::queue::send_when_ready(&self.peripheral_delegate.ivars().ready, || {
                // Máy mới có thể đăng ký sau khi đã cắt mẩu. Chỉ gửi mẩu cũ
                // cho các máy nhận vừa, không cắt cụt CRC hay đầu đề.
                // Luồng riêng không có vòng lặp AppKit để thu hồi đối tượng tạm mỗi lượt.
                objc2::rc::autoreleasepool(|_| unsafe {
                    let Some(all) = char.subscribedCentrals() else {
                        return true;
                    };
                    let targets: Vec<_> = all
                        .iter_retained()
                        .filter(|c| super::queue::payload(c.maximumUpdateValueLength()) >= data.len())
                        .collect();
                    if targets.is_empty() {
                        return true;
                    }
                    let targets = NSArray::from_vec(targets);
                    self.cb_peripheral_manager
                        .updateValue_forCharacteristic_onSubscribedCentrals(
                            &data,
                            char,
                            Some(&targets),
                        )
                })
            })
            .await;
            return Ok(());
        }
        Err(Error::from_type(ErrorType::CoreBluetooth))
    }

    // Peripheral with cache value must only have Read permission, else it will crash
    // TODO: throw proper error, or catch Objc errors
    async fn add_service(&mut self, service: &Service) -> Result<(), Error> {
        if self
            .peripheral_delegate
            .is_waiting_for_service_result(service.uuid)
        {
            return Err(Error::from_string(
                "Already in progress".to_string(),
                ErrorType::CoreBluetooth,
            ));
        }

        unsafe {
            let mut characteristics: Vec<Retained<CBCharacteristic>> = Vec::new();

            for char in service.characteristics.iter() {
                if char.properties.iter().any(|p| {
                    matches!(
                        p,
                        CharacteristicProperty::Write
                            | CharacteristicProperty::WriteWithoutResponse
                    )
                }) {
                    if let Ok(mut ids) = self.peripheral_delegate.ivars().writable.lock() {
                        ids.push((service.uuid, char.uuid));
                    }
                }
                let cb_char = parse_characteristic(char);
                characteristics.push(Retained::into_super(cb_char.clone()));
                self.cached_characteristics.insert(char.uuid, cb_char);
            }

            let mutable_service: Retained<CBMutableService> =
                CBMutableService::initWithType_primary(
                    CBMutableService::alloc(),
                    &uuid_to_cbuuid(service.uuid),
                    service.primary,
                );

            if !characteristics.is_empty() {
                let chars = NSArray::from_vec(characteristics);
                mutable_service.setCharacteristics(Some(&chars));
            }

            return self
                .peripheral_delegate
                .ensure_service_added(service.uuid, || {
                    self.cb_peripheral_manager.addService(&mutable_service)
                })
                .await;
        }
    }
}

pub fn is_authorized() -> bool {
    let authorization = unsafe { CBManager::authorization_class() };
    return authorization != CBManagerAuthorization::Restricted
        && authorization != CBManagerAuthorization::Denied;
}
