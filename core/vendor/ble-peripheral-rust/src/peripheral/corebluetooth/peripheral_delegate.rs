use super::mac_extensions::UuidExtension;
use crate::{
    error::{Error, ErrorType},
    gatt::peripheral_event::{MacState, PeripheralEvent, PeripheralRequest},
};
use objc2::{declare_class, msg_send_id, mutability, rc::Retained, ClassType, DeclaredClass};
use objc2_core_bluetooth::{
    CBATTError, CBATTRequest, CBCentral, CBCharacteristic, CBManager, CBManagerAuthorization,
    CBManagerState, CBPeripheralManager, CBPeripheralManagerDelegate, CBService,
};
use objc2_foundation::{NSArray, NSData, NSError, NSObject, NSObjectProtocol};
use std::{
    collections::HashMap,
    fmt::Debug,
    sync::{Arc, Mutex},
};
use tokio::sync::{mpsc::Sender, oneshot, watch};
use tokio::time::{timeout, Duration};
use uuid::Uuid;

pub struct IVars {
    pub sender: Sender<PeripheralEvent>,
    state: watch::Sender<MacState>,
    pub ready: watch::Sender<()>,
    pub writable: Mutex<Vec<(Uuid, Uuid)>>,
    pub name: Mutex<Vec<u8>>,
    subscribers: Mutex<super::queue::Subscribers>,
    limit: watch::Sender<usize>,
    beacon: watch::Receiver<Option<(Uuid, Vec<u8>)>>,
    pub services_resolver: Arc<Mutex<HashMap<Uuid, oneshot::Sender<Option<String>>>>>,
    pub advertisement_resolver: Arc<Mutex<Option<oneshot::Sender<Option<String>>>>>,
}

declare_class!(
    #[derive(Debug)]
    pub struct PeripheralDelegate;

    unsafe impl ClassType for PeripheralDelegate {
        type Super = NSObject;
        type Mutability = mutability::InteriorMutable;
        const NAME: &'static str = "PeripheralManagerDelegate";
    }

    impl DeclaredClass for PeripheralDelegate {
        type Ivars = IVars;
    }

    unsafe impl NSObjectProtocol for PeripheralDelegate {}

    unsafe impl CBPeripheralManagerDelegate for PeripheralDelegate {
        #[method(peripheralManagerDidUpdateState:)]
         fn delegate_peripheralmanagerdidupdatestate(&self, peripheral: &CBPeripheralManager){
            let state = unsafe { peripheral.state() };
            let auth = unsafe { CBManager::authorization_class() };
            let status = match auth {
                CBManagerAuthorization::Denied | CBManagerAuthorization::Restricted => MacState::Denied,
                _ if state == CBManagerState::Unsupported => MacState::Unsupported,
                CBManagerAuthorization::NotDetermined => MacState::Pending,
                _ => match state {
                    CBManagerState::Unauthorized => MacState::Denied,
                    CBManagerState::PoweredOn => MacState::On,
                    CBManagerState::PoweredOff => MacState::Off,
                    CBManagerState::Resetting => MacState::Resetting,
                    _ => MacState::Pending,
                }
            };
            self.ivars().state.send_replace(status);
        }

        #[method(peripheralManagerIsReadyToUpdateSubscribers:)]
        fn ready_to_update(&self, _: &CBPeripheralManager) {
            self.ivars().ready.send_replace(());
        }

        #[method(peripheralManagerDidStartAdvertising:error:)]
        fn delegate_peripheralmanagerdidstartadvertising_error(&self, _: &CBPeripheralManager,error: Option<&NSError>){
            let mut error_desc: Option<String> = None;
            if let Some(error) = error {
                error_desc = Some(error.localizedDescription().to_string());
            }
            log::debug!("Advertising, Error: {error_desc:?}");
            if let Ok(mut resolver) = self.ivars().advertisement_resolver.lock() {
                let sender_opt = resolver.take();
                drop(resolver);
                if let Some(sender) = sender_opt {
                    let _ = sender.send(error_desc);
                }
            }
        }

        #[method(peripheralManager:didAddService:error:)]
         fn delegate_peripheralmanager_didaddservice_error(&self, _: &CBPeripheralManager,service: &CBService, error: Option<&NSError>){
            let mut error_desc: Option<String> = None;
            if let Some(error) = error {
                error_desc = Some(error.localizedDescription().to_string());
            }
            log::debug!("AddServices, Error: {error_desc:?}");

            if let  Ok(mut resolver) = self.ivars().services_resolver.lock() {
                if let Some(sender) = resolver.remove(&service.get_uuid()) {
                    drop(resolver);
                    let _ = sender.send(error_desc);
                }
            }
        }

        #[method(peripheralManager:central:didSubscribeToCharacteristic:)]
         fn delegate_peripheralmanager_central_didsubscribetocharacteristic(
            &self,
            _: &CBPeripheralManager,
            central: &CBCentral,
            characteristic: &CBCharacteristic,
        ){
            self.subscription(central, characteristic, true);
        }

        #[method(peripheralManager:central:didUnsubscribeFromCharacteristic:)]
        fn unsubscribed(&self, _: &CBPeripheralManager, central: &CBCentral, characteristic: &CBCharacteristic) {
            self.subscription(central, characteristic, false);
        }

        #[method(peripheralManager:didReceiveReadRequest:)]
         fn delegate_peripheralmanager_didreceivereadrequest(
            &self,
            manager: &CBPeripheralManager,
            request: &CBATTRequest,
        ){
            // StudyDocs: Đọc TREE hoặc tên phòng từ bản sao tại chỗ. Không chờ task ứng dụng trên dispatch queue.
            unsafe {
                let id = request.characteristic().get_uuid();
                let snapshot = self.ivars().beacon.borrow();
                let result = match self.ivars().name.lock() {
                    Ok(name) => {
                        let data = snapshot.as_ref().filter(|(uuid, _)| *uuid == id)
                            .map_or(name.as_slice(), |(_, value)| value.as_slice());
                        match data.get(request.offset()..) {
                            Some(bytes) => {
                                request.setValue(Some(&NSData::from_vec(bytes.to_vec())));
                                CBATTError::Success
                            }
                            None => CBATTError::InvalidOffset,
                        }
                    },
                    Err(_) => CBATTError::UnlikelyError,
                };
                manager.respondToRequest_withResult(request, result);
            }
        }

        #[method(peripheralManager:didReceiveWriteRequests:)]
         fn delegate_peripheralmanager_didreceivewriterequests(
            &self,
            manager: &CBPeripheralManager,
            requests: &NSArray<CBATTRequest>,
        ){
            let Some(first) = requests.iter().next() else { return };
            let result = self.enqueue_writes(requests).err().unwrap_or(CBATTError::Success);
            unsafe { manager.respondToRequest_withResult(first, result) };
        }
    }
);

impl PeripheralDelegate {
    pub fn new(
        sender: Sender<PeripheralEvent>,
        state: watch::Sender<MacState>,
        limit: watch::Sender<usize>,
        beacon: watch::Receiver<Option<(Uuid, Vec<u8>)>>,
    ) -> Retained<PeripheralDelegate> {
        let this = PeripheralDelegate::alloc().set_ivars(IVars {
            sender,
            state,
            limit,
            beacon,
            ready: watch::channel(()).0,
            writable: Mutex::default(),
            name: Mutex::default(),
            subscribers: Mutex::default(),
            services_resolver: Arc::new(Mutex::new(HashMap::new())),
            advertisement_resolver: Arc::new(Mutex::new(None)),
        });
        unsafe { msg_send_id![super(this), init] }
    }

    fn subscription(
        &self,
        central: &CBCentral,
        characteristic: &CBCharacteristic,
        subscribed: bool,
    ) {
        unsafe {
            let Some(service) = characteristic.service() else {
                return;
            };
            let client = central.identifier().to_string();
            if let Ok(mut all) = self.ivars().subscribers.lock() {
                let length = subscribed.then(|| central.maximumUpdateValueLength());
                let limit = all.update(&client, length);
                self.ivars().limit.send_replace(limit.unwrap_or(20));
                if limit.is_none() {
                    self.ivars().ready.send_replace(());
                }
            }
            let event = PeripheralEvent::CharacteristicSubscriptionUpdate {
                request: PeripheralRequest {
                    client,
                    service: service.get_uuid(),
                    characteristic: characteristic.get_uuid(),
                },
                subscribed,
            };
            if let Err(e) = self.ivars().sender.try_send(event) {
                log::warn!("Subscription: {e}");
            }
        }
    }

    fn enqueue_writes(&self, requests: &NSArray<CBATTRequest>) -> Result<(), CBATTError> {
        let sender = &self.ivars().sender;
        let writable = self
            .ivars()
            .writable
            .lock()
            .map_err(|_| CBATTError::UnlikelyError)?;
        let items = requests.iter().map(|request| unsafe {
            let ch = request.characteristic();
            let service = ch.service().ok_or(CBATTError::InvalidHandle)?.get_uuid();
            let characteristic = ch.get_uuid();
            if !writable.contains(&(service, characteristic)) {
                return Err(CBATTError::WriteNotPermitted);
            }
            if request.offset() != 0 {
                return Err(CBATTError::InvalidOffset);
            }
            let data = request
                .value()
                .ok_or(CBATTError::InvalidAttributeValueLength)?;
            if !(5..=512).contains(&data.len()) {
                return Err(CBATTError::InvalidAttributeValueLength);
            }
            let central = request.central();
            Ok(PeripheralEvent::WriteRequest {
                request: PeripheralRequest {
                    client: central.identifier().to_string(),
                    service,
                    characteristic,
                },
                mtu: super::queue::payload(central.maximumUpdateValueLength()) as u16 + 3,
                offset: 0,
                value: data.bytes().to_vec(),
                responder: oneshot::channel().0,
            })
        });
        super::queue::enqueue(
            sender,
            requests.len(),
            CBATTError::InsufficientResources,
            items,
        )
    }

    pub fn is_waiting_for_advertisement_result(&self) -> bool {
        if let Ok(resolver) = self.ivars().advertisement_resolver.lock() {
            return resolver.is_some();
        }
        return false;
    }

    /// Wait for delegate to ensure advertisement started successfully
    pub async fn ensure_advertisement_started(&self, start: impl FnOnce()) -> Result<(), Error> {
        let (sender, receiver) = oneshot::channel::<Option<String>>();
        {
            if let Ok(mut resolver) = self.ivars().advertisement_resolver.lock() {
                *resolver = Some(sender);
            }
        }

        start();
        let event = timeout(Duration::from_secs(5), receiver).await;

        {
            if let Ok(mut resolver) = self.ivars().advertisement_resolver.lock() {
                *resolver = None;
            }
        }
        return self.resolve_event(event);
    }

    pub fn is_waiting_for_service_result(&self, service: Uuid) -> bool {
        if let Ok(resolver) = self.ivars().services_resolver.lock() {
            return resolver.get(&service).is_some();
        }
        return false;
    }

    // Wait for event from delegate if service added successfully
    pub async fn ensure_service_added(
        &self,
        service: Uuid,
        start: impl FnOnce(),
    ) -> Result<(), Error> {
        let (sender, receiver) = oneshot::channel::<Option<String>>();
        {
            if let Ok(mut resolver) = self.ivars().services_resolver.lock() {
                resolver.insert(service, sender);
            }
        }

        start();
        let event = timeout(Duration::from_secs(5), receiver).await;

        {
            if let Ok(mut resolver) = self.ivars().services_resolver.lock() {
                resolver.remove(&service);
            }
        }

        return self.resolve_event(event);
    }

    fn resolve_event(
        &self,
        event: Result<
            Result<Option<String>, oneshot::error::RecvError>,
            tokio::time::error::Elapsed,
        >,
    ) -> Result<(), Error> {
        let event = match event {
            Ok(Ok(event)) => event,
            Ok(Err(e)) => {
                return Err(Error::from_string(
                    format!("Channel error while waiting: {}", e),
                    ErrorType::CoreBluetooth,
                ));
            }
            Err(_) => {
                return Err(Error::from_string(
                    "Timeout waiting for event".to_string(),
                    ErrorType::CoreBluetooth,
                ));
            }
        };

        if let Some(error) = event {
            return Err(Error::from_string(error, ErrorType::CoreBluetooth));
        }

        return Ok(());
    }
}
