//! Chủ phòng quyết định thứ tự và giờ. Mỗi máy chuyển tiếp giữ cùng cửa sổ 200 tin.
use super::*;
use std::collections::VecDeque;

#[derive(Default)]
pub(super) struct Chat {
    items: VecDeque<Value>,
    read_failed: bool,
    pub(super) error: bool,
}
impl Chat {
    pub(super) fn last(&self) -> &str {
        self.items.back().and_then(|v| v["id"].as_str()).unwrap_or("")
    }
    fn push(&mut self, item: Value) {
        if self.items.len() == 200 { self.items.pop_front(); }
        self.items.push_back(item);
    }
}

fn short<'a>(v: &'a Value, key: &str, limit: usize) -> Option<&'a str> {
    v[key].as_str().map(str::trim).filter(|s| !s.is_empty() && s.chars().count() <= limit)
}
fn message(v: &Value) -> Option<Value> {
    let name = short(v, "name", 40)?;
    let text = short(v, "text", 400)?;
    let id = v["id"].as_str().filter(|s| mesh::valid_mark(s))?;
    let at = v["at"].as_u64().filter(|n| *n < 8640000000000000)?;
    Some(json!({ "name":name, "text":text, "id":id, "at":at }))
}

impl Hub {
    pub(super) fn chat_enabled(&self) -> bool {
        self.role == Role::Host || (self.role == Role::Client && self.link.chat_enabled)
    }
    pub fn chat_list(&self) -> Value { json!(self.chat.items) }

    pub(super) fn load_chat(&mut self, restore: bool) {
        let path = self.dir.join(".app/chat.json");
        let data = match std::fs::read(path) {
            Ok(data) => data,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return,
            Err(e) => { crate::log!("Không đọc được trò chuyện: {e}"); self.chat.read_failed = true; self.chat.error = true; return }
        };
        let saved = serde_json::from_slice::<Value>(&data).ok().and_then(|v| {
            let room = v["room"].as_str().filter(|s| mesh::valid_mark(s))?;
            let items = v["items"].as_array()?.iter().map(message).collect::<Option<Vec<_>>>()?;
            Some((room == self.crew.room, items))
        });
        let Some((same_room, items)) = saved else {
            self.chat.read_failed = true;
            self.chat.error = true;
            return;
        };
        if restore && same_room {
            for item in items { self.chat.push(item) }
        }
    }
    pub(super) fn save_chat(&mut self) {
        if self.chat.read_failed { return }
        let dir = self.dir.join(".app");
        let data = json!({"room":self.crew.room, "items":self.chat.items});
        let tmp = dir.join("chat.tmp");
        let result = std::fs::write(&tmp, data.to_string()).and_then(|_| std::fs::rename(tmp, dir.join("chat.json")));
        if let Err(e) = &result { crate::log!("Không ghi được trò chuyện: {e}") }
        self.chat.error = result.is_err();
    }
    pub fn chat_send(&mut self, v: &Value) -> bool {
        if !self.chat_enabled() { return false }
        let (Some(name), Some(text)) = (short(v, "name", 40), short(v, "text", 400)) else { return false };
        let id = match v["id"].as_str() {
            Some(id) if mesh::valid_mark(id) => id.to_owned(),
            None if v.get("id").is_none() => mesh::new_mark(),
            _ => return false,
        };
        if self.chat.items.iter().any(|item| item["id"] == id) { return true }
        if self.role == Role::Client && self.link.connected {
            self.send_up(0, json!({"t":"chatSend","id":id,"name":name,"text":text}).to_string().into_bytes());
        } else if self.role == Role::Host {
            let at = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
            let prev = self.chat.last().to_owned();
            self.chat.push(json!({"id":id,"name":name,"text":text,"at":at}));
            self.save_chat();
            self.broadcast_chat(&prev);
        } else { return false }
        true
    }
    fn broadcast_chat(&mut self, prev: &str) {
        let ids: Vec<_> = self.members().filter(|(_,s)| s.chat).map(|(&id,_)| id).collect();
        for sid in ids { self.chat_page(sid, prev) }
    }
    pub(super) fn chat_request(&mut self, sid: u16, m: &Value) {
        if !self.chat_enabled() { return }
        let Some(s) = self.sessions.get_mut(&sid).filter(|s| s.joined > 0) else { return };
        s.chat = true;
        if m["t"] == "chatSend" { self.chat_send(m); return }
        if let Some(after) = m["chat"].as_str().filter(|s| s.is_empty() || mesh::valid_mark(s)) {
            self.chat_page(sid, after)
        }
    }
    // Gửi từng nhóm nhỏ, ping mang mã cuối để bù tin bị rơi trên sóng.
    fn chat_page(&mut self, sid: u16, after: &str) {
        if self.chat.last() == after || self.out.waiting(sid, 0) > 8 { return }
        let list = &self.chat.items;
        let start = list.iter().position(|v| v["id"] == after).map_or(0, |i| i + 1);
        let items: Vec<_> = list.iter().skip(start).take(8).collect();
        self.ctrl(sid, json!({"t":"chat","after":after,"reset":start==0,"items":items,"more":start+items.len()<list.len()}));
    }
    pub(super) fn ask_chat(&mut self) {
        self.send_up(0, json!({"t":"chatGet","chat":self.chat.last()}).to_string().into_bytes());
    }
    pub(super) fn receive_chat(&mut self, m: &Value) {
        if m["after"] != self.chat.last() { return }
        let Some(items) = m["items"].as_array().filter(|v| v.len() <= 8) else { return };
        let Some(batch) = items.iter().map(message).collect::<Option<Vec<_>>>() else { return };
        let prev = self.chat.last().to_owned();
        if m["reset"] == true { self.chat.items.clear() }
        for item in batch { self.chat.push(item) }
        if self.chat.last() != prev {
            self.broadcast_chat(&prev);
            if m["more"] == true { self.ask_chat() }
        }
    }
}
