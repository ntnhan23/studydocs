//! Tra cứu: đọc tên, môn, thẻ và chữ của tài liệu; tìm có dấu lẫn không dấu.
//! Môn và thẻ nằm trong map `meta` của chính tài liệu nên tự đồng bộ: `subject`, và mỗi thẻ một khoá `tag:<tên>`
//! (hai máy cùng thêm thẻ khác nhau thì giữ được cả hai).
use serde_json::{json, Value};
use unicode_normalization::{char::is_combining_mark, UnicodeNormalization};
use yrs::types::text::YChange;
use yrs::types::xml::{Xml, XmlElementRef, XmlFragment, XmlOut};
use yrs::{Any, Doc, Map, Out, ReadTxn, Text, Transact, WriteTxn};

const SNIPPET: usize = 160;
const MAX_DOCS: usize = 20;
const MAX_HITS: usize = 3;

#[derive(Clone, Default, Debug, PartialEq)]
pub struct Meta {
    pub title: String,
    pub subject: String,
    pub tags: Vec<String>,
    pub pin: bool,
    pub by: String, // người sửa cuối
    pub kind: String, // "board" = bảng trắng, trống = trang chữ
}
/// Một đoạn chữ; thứ tự trùng với thứ tự các khối chữ trong trình soạn thảo
#[derive(Clone, Debug)]
pub struct Block {
    heading: bool,
    text: String,
}
/// Một tệp đính kèm được nhắc tới: ảnh, hoặc khối `file` (PDF)
#[derive(Clone, Debug, PartialEq)]
pub struct FileRef {
    pub hash: String,
    pub size: u64,
    pub name: String,         // trống với ảnh
    pub pdf: bool,
    pub block: Option<usize>, // khối chữ đứng ngay trước nó
}
#[derive(Clone, Default)]
pub struct Info {
    pub meta: Meta,
    pub blocks: Vec<Block>,
    pub links: Vec<String>, // mã các trang được nhắc tới
    pub cards: Vec<String>, // mã các thẻ hỏi đáp
    pub files: Vec<FileRef>,
}

pub fn meta_of(doc: &Doc) -> Meta {
    let t = doc.transact();
    let Some(m) = t.get_map("meta") else { return Meta::default() };
    let get = |k| m.get(&t, k).map(|v| v.to_string(&t)).unwrap_or_default();
    let mut tags: Vec<String> = m.keys(&t).filter_map(|k| k.strip_prefix("tag:").map(|s| s.nfc().collect())).collect();
    tags.sort();
    Meta { title: get("title").nfc().collect(), subject: get("subject").nfc().collect(), tags, pin: get("pin") == "true", by: get("by"), kind: get("kind") }
}
pub fn info_of(doc: &Doc) -> Info {
    let meta = meta_of(doc);
    let t = doc.transact();
    let mut info = Info { meta, ..Default::default() };
    if let Some(f) = t.get_xml_fragment("content") {
        f.children(&t).for_each(|n| walk(&t, n, 0, &mut info));
    }
    // chữ trên bảng vẽ (xem board.js), xếp sau mọi đoạn văn để không lệch thứ tự khối
    let boards: Vec<String> = t.root_refs().filter(|(k, _)| k.starts_with("board:")).map(|(k, _)| k.to_string()).collect();
    for b in boards {
        let Some(m) = t.get_map(b.as_str()) else { continue };
        for (_, v) in m.iter(&t) {
            let Out::Any(Any::Map(o)) = v else { continue };
            if let Some(Any::String(s)) = o.get("text") {
                info.blocks.push(Block { heading: false, text: s.nfc().collect() });
            }
        }
    }
    info
}
fn attr<T: ReadTxn>(t: &T, e: &XmlElementRef, name: &str) -> String {
    e.get_attribute(t, name).map(|v| v.to_string(t)).unwrap_or_default()
}
fn walk<T: ReadTxn>(t: &T, node: XmlOut, depth: usize, out: &mut Info) {
    let XmlOut::Element(e) = node else { return };
    if depth > 64 {
        return;
    }
    let kids: Vec<XmlOut> = e.children(t).collect();
    let tag = e.tag().to_string();
    if matches!(tag.as_str(), "paragraph" | "heading" | "codeBlock") {
        let mut text = String::new();
        for k in kids {
            match k {
                XmlOut::Text(x) => for d in x.diff(t, YChange::identity) {
                    if let Out::Any(Any::String(s)) = d.insert { text.push_str(&s) }
                },
                XmlOut::Element(x) if x.tag().as_ref() == "pageLink" => {
                    text.push_str(&attr(t, &x, "label"));
                    let page = attr(t, &x, "page");
                    if !page.is_empty() && !out.links.contains(&page) { out.links.push(page) }
                }
                XmlOut::Element(x) => { // công thức trong dòng, hoặc xuống dòng
                    text.push(' ');
                    text.push_str(&attr(t, &x, "latex"));
                }
                _ => {}
            }
        }
        out.blocks.push(Block { heading: tag == "heading", text: text.nfc().collect() });
    } else if tag == "blockMath" {
        out.blocks.push(Block { heading: false, text: attr(t, &e, "latex").nfc().collect() });
    } else {
        if tag == "flashcard" {
            let cid = attr(t, &e, "cid");
            if !cid.is_empty() && !out.cards.contains(&cid) { out.cards.push(cid) }
        }
        if matches!(tag.as_str(), "file" | "image") {
            let hash = attr(t, &e, "file");
            if crate::files::valid(&hash) {
                let size = attr(t, &e, "size").parse::<f64>().unwrap_or(0.0) as u64;
                let pdf = tag == "file" && attr(t, &e, "mime") == "application/pdf";
                out.files.push(FileRef { hash, size, pdf, name: if tag == "file" { tidy(&attr(t, &e, "name")) } else { String::new() }, block: out.blocks.len().checked_sub(1) });
            }
        }
        kids.into_iter().for_each(|k| walk(t, k, depth + 1, out));
    }
}
/// Các ảnh kiểu cũ: nội dung nằm thẳng trong thuộc tính src
pub fn inline_images(doc: &Doc) -> Vec<String> {
    fn go<T: ReadTxn>(t: &T, n: XmlOut, depth: usize, out: &mut Vec<String>) {
        let XmlOut::Element(e) = n else { return };
        if e.tag().as_ref() == "image" {
            let src = attr(t, &e, "src");
            if src.starts_with("data:image/") { out.push(src) }
        } else if depth < 64 {
            e.children(t).for_each(|k| go(t, k, depth + 1, out));
        }
    }
    let (t, mut out) = (doc.transact(), vec![]);
    if let Some(f) = t.get_xml_fragment("content") { f.children(&t).for_each(|n| go(&t, n, 0, &mut out)) }
    out
}

/// Sửa môn/thẻ/ghim. `patch`: {"subject": "...", "add": ["thẻ"], "remove": ["thẻ"], "pin": true}
pub fn set_meta(doc: &Doc, patch: &Value) {
    let clean = |v: &Value, max| v.as_str().map(|s| s.split_whitespace().collect::<Vec<_>>().join(" ").nfc().take(max).collect::<String>());
    let tags = |k: &str| patch[k].as_array().into_iter().flatten().take(20)
        .filter_map(|v| clean(v, 30)).map(|s| s.trim_start_matches('#').trim().to_string()).filter(|s| !s.is_empty()).collect::<Vec<_>>();
    let have = meta_of(doc);
    let mut t = doc.transact_mut();
    let m = t.get_or_insert_map("meta");
    if let Some(s) = clean(&patch["subject"], 60).filter(|s| *s != have.subject) {
        m.insert(&mut t, "subject", s);
    }
    if let Some(p) = patch["pin"].as_bool().filter(|p| *p != have.pin) {
        m.insert(&mut t, "pin", p);
    }
    for x in tags("remove").iter().filter(|x| have.tags.contains(x)) {
        m.remove(&mut t, &format!("tag:{x}"));
    }
    for x in tags("add").iter().filter(|x| !have.tags.contains(x)) {
        m.insert(&mut t, format!("tag:{x}"), true);
    }
}

/// Bỏ dấu và viết thường, giữ đúng một ô cho mỗi ký tự gốc để còn biết chỗ tô sáng
fn fold(c: char) -> char {
    match c {
        'đ' | 'Đ' => 'd',
        _ => std::iter::once(c).nfd().find(|x| !is_combining_mark(*x)).and_then(|x| x.to_lowercase().next()).unwrap_or(' '),
    }
}
pub fn tidy(s: &str) -> String {
    s.nfc().collect()
}
pub fn plain(s: &str) -> String {
    s.chars().map(fold).collect()
}
// Bìa môn chỉ cần mã trang, không lấy đoạn trích hay giới hạn 20 kết quả như Ctrl+K.
pub fn in_subject<'a>(docs: impl Iterator<Item = (Value, &'a Info)>, subject: &str, query: &str) -> Vec<Value> {
    let q = plain(&query.nfc().take(200).collect::<String>());
    let words: Vec<_> = q.split_whitespace().collect();
    docs.filter(|(_, info)| info.meta.subject == subject && !words.is_empty()).filter_map(|(d, info)| {
        let mut missing = words.clone();
        for text in std::iter::once(&info.meta.title).chain(info.blocks.iter().map(|b| &b.text)) {
            let s = plain(text);
            missing.retain(|word| !s.contains(*word));
            if missing.is_empty() { return Some(json!({"id": d["id"]})) }
        }
        None
    }).collect()
}
fn lower(c: char) -> char {
    c.to_lowercase().next().unwrap_or(c)
}
struct Term {
    plain: Vec<char>,
    exact: Vec<char>,
}
fn find(hay: &[char], needle: &[char]) -> Vec<usize> {
    if needle.is_empty() || hay.len() < needle.len() { return vec![] }
    hay.windows(needle.len()).enumerate().filter(|(_, w)| *w == needle).map(|(i, _)| i).collect()
}
/// Điểm của một từ trong một đoạn: đúng dấu hơn khác dấu, đầu từ hơn giữa từ
fn rate(text: &str, terms: &[Term]) -> (Vec<u32>, Vec<(usize, usize)>) {
    let chars: Vec<char> = text.chars().collect();
    let plain: Vec<char> = chars.iter().map(|c| fold(*c)).collect();
    let exact: Vec<char> = chars.iter().map(|c| lower(*c)).collect();
    let mut marks = vec![];
    let points = terms.iter().map(|t| {
        // từ quá ngắn mà khớp giữa chữ khác thì chỉ gây rối: 1 chữ cái phải là cả từ, 2 chữ cái phải ở đầu từ
        let word = |i: usize| i >= plain.len() || !plain[i].is_alphanumeric();
        let fits = |i: &usize| t.plain.len() > 2 || ((*i == 0 || word(i - 1)) && (t.plain.len() == 2 || word(i + 1)));
        find(&plain, &t.plain).into_iter().filter(fits).map(|i| {
            marks.push((i, i + t.plain.len()));
            let starts = i == 0 || !plain[i - 1].is_alphanumeric();
            1 + if exact[i..].starts_with(&t.exact) { 3 } else { 0 } + if starts { 2 } else { 0 }
        }).max().unwrap_or(0)
    }).collect();
    marks.sort();
    (points, marks)
}
/// Cắt đoạn quanh chỗ khớp đầu tiên, trả [[chữ, có tô sáng không], ...]
fn snippet(text: &str, marks: &[(usize, usize)]) -> Value {
    let chars: Vec<char> = text.chars().collect();
    let first = marks.first().map_or(0, |m| m.0);
    let mut from = if chars.len() <= SNIPPET { 0 } else { first.saturating_sub(40) };
    while from > 0 && from < first && chars[from - 1] != ' ' { from += 1 }
    let to = (from + SNIPPET).min(chars.len());
    let mut parts: Vec<(String, bool)> = vec![];
    if from > 0 { parts.push(("…".into(), false)) }
    for (i, c) in chars[from..to].iter().enumerate() {
        let on = marks.iter().any(|(a, b)| (*a..*b).contains(&(from + i)));
        match parts.last_mut() {
            Some((s, o)) if *o == on => s.push(*c),
            _ => parts.push((c.to_string(), on)),
        }
    }
    if to < chars.len() { parts.push(("…".into(), false)) }
    json!(parts)
}

/// Mọi từ trong câu hỏi đều phải có mặt đâu đó trong tài liệu (tên, môn, thẻ, nội dung, hoặc PDF đính kèm).
/// `pages` cho biết chữ từng trang của một tệp; kết quả nằm trong PDF có thêm `file` và `page` (đếm từ 1).
pub fn search<'a>(docs: impl Iterator<Item = (Value, &'a Info)>, query: &str, pages: &mut dyn FnMut(&str) -> Option<std::sync::Arc<Vec<crate::files::Page>>>) -> Vec<Value> {
    let terms: Vec<Term> = query.nfc().take(200).collect::<String>().split_whitespace().take(8)
        .map(|w| Term { plain: w.chars().map(fold).collect(), exact: w.chars().map(lower).collect() }).collect();
    if terms.is_empty() { return vec![] }
    let whole: Vec<char> = query.nfc().map(fold).collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ").chars().collect();
    let has_whole = |s: &str| terms.len() > 1 && !find(&s.chars().map(fold).collect::<Vec<_>>(), &whole).is_empty();
    let mut found: Vec<Value> = docs.filter_map(|(mut d, info)| {
        let mut best = vec![0u32; terms.len()];
        let mut keep = |points: &[u32], weight: u32| points.iter().zip(&mut best).for_each(|(p, b)| *b = (*b).max(p * weight));
        let (p, title_marks) = rate(&info.meta.title, &terms);
        keep(&p, 10);
        let labels = std::iter::once(&info.meta.subject).chain(&info.meta.tags).cloned().collect::<Vec<_>>().join(" | ");
        keep(&rate(&labels, &terms).0, 6);
        let (mut hits, mut under) = (vec![], "");
        // PDF: lọc nhanh bằng chữ đã bỏ dấu rồi mới chấm điểm, vì một cuốn sách có thể dài hàng nghìn trang
        let needles: Vec<String> = terms.iter().map(|t| t.plain.iter().collect()).collect();
        let mut seen = std::collections::HashSet::new();
        let books: Vec<_> = info.files.iter().filter(|f| f.pdf && seen.insert(&f.hash)).filter_map(|f| Some((f, pages(&f.hash)?))).collect();
        let mut leaves = vec![];
        for (f, p) in &books {
            let mut found: Vec<(usize, usize)> = p.iter().enumerate().map(|(i, p)| (needles.iter().filter(|n| p.plain.contains(n.as_str())).count(), i)).filter(|x| x.0 > 0).collect();
            found.sort_by_key(|x| (std::cmp::Reverse(x.0), x.1));
            for (_, i) in found.into_iter().take(60) {
                let (points, marks) = rate(&p[i].text, &terms);
                keep(&points, 2);
                let matched = points.iter().filter(|x| **x > 0).count() as u32;
                if matched > 0 { leaves.push((points.iter().sum::<u32>() + 20 * matched + if has_whole(&p[i].text) { 30 } else { 0 }, matched, *f, i, snippet(&p[i].text, &marks))) }
            }
        }
        info.files.iter().for_each(|f| keep(&rate(&f.name, &terms).0, 5));
        for (n, b) in info.blocks.iter().enumerate() {
            let (p, marks) = rate(&b.text, &terms);
            keep(&p, if b.heading { 5 } else { 2 });
            if !marks.is_empty() {
                let matched = p.iter().filter(|x| **x > 0).count() as u32;
                let score = p.iter().sum::<u32>() + 20 * matched + if b.heading { 5 } else { 0 } + if has_whole(&b.text) { 30 } else { 0 };
                hits.push((score, n, under, b, marks, matched));
            }
            if b.heading { under = &b.text }
        }
        if best.contains(&0) { return None }
        // bỏ đoạn chỉ dính một hai từ khi đã có đoạn khớp gần đủ
        let most = hits.iter().map(|h| h.5).chain(leaves.iter().map(|l| l.1)).max().unwrap_or(0);
        hits.retain(|h| h.5 * 2 > most);
        leaves.retain(|l| l.1 * 2 > most);
        hits.sort_by_key(|h| (std::cmp::Reverse(h.0), h.1));
        let phrase = has_whole(&info.meta.title) as u32 * 40 + (hits.iter().any(|h| h.0 >= 50) || leaves.iter().any(|l| l.0 >= 50)) as u32 * 10;
        d["score"] = json!(best.iter().sum::<u32>() + phrase);
        if !title_marks.is_empty() { d["titleParts"] = snippet(&info.meta.title, &title_marks) }
        let mut all: Vec<(u32, Value)> = hits.iter().take(MAX_HITS).map(|(score, n, under, b, marks, _)| (*score, json!({"block": n, "heading": b.heading, "under": under, "parts": snippet(&b.text, marks)}))).collect();
        leaves.sort_by_key(|l| std::cmp::Reverse(l.0));
        all.extend(leaves.into_iter().take(MAX_HITS).map(|(score, _, f, i, parts)| (score, json!({"block": f.block, "file": f.hash, "page": i + 1, "under": f.name, "parts": parts}))));
        all.sort_by_key(|h| std::cmp::Reverse(h.0));
        d["hits"] = all.into_iter().map(|h| h.1).collect();
        Some(d)
    }).collect();
    rank(&mut found);
    found
}
pub fn rank(found: &mut Vec<Value>) {
    found.sort_by_key(|d| std::cmp::Reverse((d["score"].as_u64(), d["updatedAt"].as_u64())));
    found.truncate(MAX_DOCS);
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use yrs::{XmlElementPrelim, XmlTextPrelim};

    /// Dựng tài liệu giống hệt cách trình soạn thảo ghi: content > heading/paragraph/bulletList > ... > chữ
    pub fn sample(title: &str, blocks: &[(&str, &str)]) -> Doc {
        // đếm vị trí kiểu UTF-16 như trình duyệt, nếu không sẽ cắt giữa một chữ có dấu
        let d = Doc::with_options(yrs::Options { offset_kind: yrs::OffsetKind::Utf16, ..Default::default() });
        let (m, f) = (d.get_or_insert_map("meta"), d.get_or_insert_xml_fragment("content"));
        let mut t = d.transact_mut();
        m.insert(&mut t, "title", title);
        for (tag, text) in blocks {
            let parent = if *tag == "li" {
                let ul = f.push_back(&mut t, XmlElementPrelim::empty("bulletList"));
                let li = ul.push_back(&mut t, XmlElementPrelim::empty("listItem"));
                li.push_back(&mut t, XmlElementPrelim::empty("paragraph"))
            } else {
                f.push_back(&mut t, XmlElementPrelim::empty(*tag))
            };
            let x = parent.push_back(&mut t, XmlTextPrelim::new(*text));
            if text.len() > 6 { x.format(&mut t, 0, 3, [("bold".into(), Any::Map(Default::default()))].into()) } // chữ đậm không được lẫn vào
        }
        drop(t);
        d
    }
    fn ask(docs: &[Info], q: &str) -> Vec<Value> {
        search(docs.iter().enumerate().map(|(i, d)| (json!({"id": i, "updatedAt": i}), d)), q, &mut |_| None)
    }
    fn marked(v: &Value) -> Vec<&str> {
        v.as_array().unwrap().iter().filter(|p| p[1] == true).map(|p| p[0].as_str().unwrap()).collect()
    }

    #[test]
    fn subject_filter_ignores_labels_and_global_limit() {
        let mut info = info_of(&sample("Định luật", &[("paragraph", "Dòng điện")]));
        info.meta.subject = "Vật lý".into();
        info.meta.tags.push("thi".into());
        let run = |subject: &str, q: &str| in_subject((0..25).map(|id| (json!({"id": id}), &info)), subject, q);
        assert_eq!(run("Vật lý", "dinh dien").len(), 25);
        assert!(run("Vật lý", "vat ly").is_empty());
        assert!(run("Vật lý", "thi").is_empty());
        assert!(run("Toán", "dien").is_empty());
    }
    #[test]
    fn finds_text_on_a_board() {
        let d = Doc::new();
        {
            let mut t = d.transact_mut();
            let m = t.get_or_insert_map("board:main");
            m.insert(&mut t, "a", Any::from(std::collections::HashMap::from([("type".to_string(), Any::from("text")), ("text".to_string(), Any::from("sơ đồ quang hợp"))])));
            m.insert(&mut t, "b~", vec![1u8, 2, 3]);
            let meta = t.get_or_insert_map("meta");
            meta.insert(&mut t, "kind", "board");
        }
        let bytes = d.transact().encode_state_as_update_v1(&yrs::StateVector::default());
        let e = Doc::new();
        e.transact_mut().apply_update(yrs::updates::decoder::Decode::decode_v1(&bytes).unwrap()).unwrap();
        let info = info_of(&e);
        assert_eq!((info.meta.kind.as_str(), info.blocks.len()), ("board", 1));
        assert_eq!(search(std::iter::once((json!({}), &info)), "quang hop", &mut |_| None).len(), 1);
    }
    #[test]
    fn collects_links_and_cards() {
        let d = Doc::new();
        let f = d.get_or_insert_xml_fragment("content");
        {
            let mut t = d.transact_mut();
            let card = f.push_back(&mut t, XmlElementPrelim::empty("flashcard"));
            card.insert_attribute(&mut t, "cid", "c1");
            let q = card.push_back(&mut t, XmlElementPrelim::empty("cardQ"));
            let p = q.push_back(&mut t, XmlElementPrelim::empty("paragraph"));
            p.push_back(&mut t, XmlTextPrelim::new("Xem "));
            let a = p.push_back(&mut t, XmlElementPrelim::empty("pageLink"));
            a.insert_attribute(&mut t, "page", "trang2");
            a.insert_attribute(&mut t, "label", "Quang hợp");
        }
        let i = info_of(&d);
        assert_eq!((i.links.as_slice(), i.cards.as_slice()), (&["trang2".to_string()][..], &["c1".to_string()][..]));
        assert_eq!(i.blocks[0].text, "Xem Quang hợp");
    }

    #[test]
    fn short_words_match_whole_words() {
        let r = ask(&[info_of(&sample("Ghi chung", &[("paragraph", "Bình gõ ở đây"), ("paragraph", "Đường Bluetooth chậm")]))], "go o day");
        assert_eq!(r[0]["hits"].as_array().unwrap().len(), 1);
        assert_eq!(marked(&r[0]["hits"][0]["parts"]), ["gõ", "ở", "đây"]);
    }

    #[test]
    fn finds_with_and_without_accents() {
        let docs = [
            info_of(&sample("Quang hợp", &[("heading", "Pha sáng"), ("paragraph", "Diệp lục hấp thụ ánh sáng ở màng tilacoit."), ("li", "Đường glucôzơ tạo ra ở pha tối")])),
            info_of(&sample("Định luật Ôm", &[("paragraph", "Cường độ dòng điện tỉ lệ thuận với hiệu điện thế.")])),
        ];
        for q in ["diep luc", "DIỆP LỤC", "diệp lục"] {
            let r = ask(&docs, q);
            assert_eq!(r.len(), 1, "{q}");
            assert_eq!(r[0]["id"], 0);
            assert_eq!(r[0]["hits"][0]["under"], "Pha sáng");
            assert_eq!(marked(&r[0]["hits"][0]["parts"]), ["Diệp", "lục"]);
        }
        assert_eq!(ask(&docs, "duong gluco")[0]["hits"][0]["block"], 2); // trong danh sách
        assert_eq!(ask(&docs, "dinh luat om")[0]["id"], 1);
        assert_eq!(ask(&docs, "quang tilacoit").len(), 1); // từ ở tên + từ trong bài
        assert!(ask(&docs, "quang điện thế").is_empty()); // không tài liệu nào có đủ
        assert!(ask(&docs, "   ").is_empty() && ask(&docs, "<b>").is_empty());
        // chữ gõ kiểu tổ hợp (máy Mac hay dùng) vẫn khớp
        assert_eq!(ask(&docs, &"diệp".nfd().collect::<String>()).len(), 1);
    }

    #[test]
    fn finds_decomposed_metadata() {
        let d = sample(&"Định luật Ôm".nfd().collect::<String>(), &[]);
        {
            let mut t = d.transact_mut();
            let m = t.get_or_insert_map("meta");
            m.insert(&mut t, "subject", "Vật lý".nfd().collect::<String>());
            m.insert(&mut t, "tag:điện".nfd().collect::<String>(), true);
        }
        let docs = [info_of(&d)];
        assert_eq!(docs[0].meta.title, "Định luật Ôm");
        assert_eq!(docs[0].meta.subject, "Vật lý");
        assert_eq!(docs[0].meta.tags, ["điện"]);
        for q in ["luật Ôm vật điện", "luat om vat dien"] {
            let r = ask(&docs, q);
            assert_eq!(r.len(), 1);
            assert_eq!(r[0]["titleParts"], json!([["Định ", false], ["luật", true], [" ", false], ["Ôm", true]]));
        }
    }

    #[test]
    fn exact_accents_and_titles_rank_first() {
        let docs = [
            info_of(&sample("a", &[("paragraph", "con ma")])),
            info_of(&sample("b", &[("paragraph", "cái má")])),
            info_of(&sample("Má", &[])),
        ];
        let ids = |q| ask(&docs, q).iter().map(|d| d["id"].as_u64().unwrap()).collect::<Vec<_>>();
        assert_eq!(ids("má"), [2, 1, 0]);
        assert_eq!(ids("ma"), [2, 0, 1]);
    }

    #[test]
    fn long_text_is_cut_around_the_match() {
        let docs = [info_of(&sample("x", &[("paragraph", &format!("{}kim cương {}", "đá ".repeat(300), "cát ".repeat(300)))]))];
        let r = ask(&docs, "kim cuong");
        let s: String = r[0]["hits"][0]["parts"].as_array().unwrap().iter().map(|p| p[0].as_str().unwrap()).collect();
        assert!(s.contains("kim cương") && s.starts_with('…') && s.ends_with('…') && s.chars().count() <= SNIPPET + 2);
    }

    #[test]
    fn subject_and_tags_are_cleaned() {
        let d = sample("x", &[]);
        set_meta(&d, &json!({"subject": "  Vật   lý ", "add": ["#ôn thi", "", "chương 3", 5]}));
        set_meta(&d, &json!({"remove": ["chương 3"]}));
        assert_eq!(meta_of(&d), Meta { title: "x".into(), subject: "Vật lý".into(), tags: vec!["ôn thi".into()], pin: false, ..Default::default() });
        set_meta(&d, &json!({"pin": true}));
        assert!(meta_of(&d).pin);
        assert_eq!(ask(&[info_of(&d)], "vat ly on thi").len(), 1);
    }

    #[test]
    fn finds_text_inside_a_pdf() {
        let hash = "ab".repeat(32);
        let d = sample("Tài liệu Lý", &[("paragraph", "Đọc trước chương này")]);
        {
            let f = d.get_or_insert_xml_fragment("content");
            let mut t = d.transact_mut();
            let x = f.push_back(&mut t, XmlElementPrelim::empty("file"));
            x.insert_attribute(&mut t, "file", hash.as_str());
            x.insert_attribute(&mut t, "name", "sach-giao-khoa.pdf");
            x.insert_attribute(&mut t, "mime", "application/pdf");
            x.insert_attribute(&mut t, "size", 5e6);
        }
        let info = info_of(&d);
        assert_eq!(info.files, [FileRef { hash: hash.clone(), size: 5_000_000, pdf: true, name: "sach-giao-khoa.pdf".into(), block: Some(0) }]);
        let pages = std::sync::Arc::new(["Mở đầu", "Giao thoa ánh sáng qua khe Young"].map(|s| crate::files::Page { text: s.into(), plain: plain(s) }).into_iter().collect::<Vec<_>>());
        let r = search(std::iter::once((json!({}), &info)), "giao thoa anh sang", &mut |h| (h == hash).then(|| pages.clone()));
        let hit = &r[0]["hits"][0];
        assert_eq!((hit["page"].as_u64(), hit["file"].as_str(), hit["block"].as_u64(), hit["under"].as_str()), (Some(2), Some(hash.as_str()), Some(0), Some("sach-giao-khoa.pdf")));
        assert_eq!(marked(&hit["parts"]), ["Giao", "thoa", "ánh", "sáng"]);
        assert_eq!(ask(&[info], "sach giao khoa").len(), 1); // chưa có chữ thì vẫn tìm được theo tên tệp
    }
}
