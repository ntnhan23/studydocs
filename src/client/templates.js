import { Extension } from '@tiptap/core'
import { prefs, t } from './prefs.js'
import { randomId } from './util.js'

// Chỉ lưu mã gợi ý trên đoạn văn. Máy cũ bỏ qua mã, vẫn đọc được toàn bộ bài.
const hints = () => ({
  cues: t('Từ khoá hoặc câu hỏi…'), notes: t('Ý chính và ví dụ…'),
  summary: t('Tóm tắt bằng lời của bạn…'), topic: t('Những ý cần nhớ…'),
  definition: t('Giải thích khái niệm…'), question: t('Đặt câu hỏi ôn tập…'),
  answer: t('Viết câu trả lời…'), people: t('Tên các thành viên…'),
  discussion: t('Ý kiến và quyết định của nhóm…'), task: t('Ai làm gì, hạn khi nào?'),
  problem: t('Ghi lại đề bài…'), given: t('Dữ kiện và yêu cầu…'),
  steps: t('Trình bày từng bước…'), result: t('Kết quả và đơn vị…')
})

export const TemplateHints = Extension.create({
  name: 'templateHints',
  addGlobalAttributes () {
    const labels = hints()
    return [{ types: ['paragraph'], attributes: {
      templateHint: {
        default: null, keepOnSplit: false,
        parseHTML: () => null,
        renderHTML: ({ templateHint: key }) => typeof key === 'string' && Object.hasOwn(labels, key) ? { 'data-hint': labels[key] } : {}
      }
    } }]
  }
})

const block = (type, content, attrs) => ({ type, content, attrs })
const text = (value) => ({ type: 'text', text: value })
const h = (value, level = 2) => block('heading', [text(value)], { level })
const p = (value) => block('paragraph', [text(value)])
const hint = (templateHint) => block('paragraph', [], { templateHint })

function cornell () {
  return [
    block('table', [
      block('tableRow', [block('tableHeader', [p(t('Gợi ý'))]), block('tableHeader', [p(t('Ghi chép'))])]),
      block('tableRow', [block('tableCell', [hint('cues')]), block('tableCell', [hint('notes')])])
    ]),
    h(t('Tóm tắt')), hint('summary')
  ]
}

function outline () {
  return [
    h(t('Chương 1'), 1), h(t('Mục 1.1')), hint('topic'),
    block('callout', [hint('definition')], { kind: 'def' }),
    block('flashcard', [block('cardQ', [hint('question')]), block('cardA', [hint('answer')])], { cid: randomId() }),
    h(t('Chương 2'), 1), h(t('Mục 2.1')), hint('topic')
  ]
}

function meeting () {
  return [
    p(t('Ngày họp: {date}', { date: new Date().toLocaleDateString(prefs.locale) })),
    h(t('Người có mặt')), hint('people'), h(t('Nội dung')), hint('discussion'),
    h(t('Việc cần làm')), block('taskList', [block('taskItem', [hint('task')], { checked: false })])
  ]
}

function exercise () {
  return [
    h(t('Đề bài')), hint('problem'), h(t('Tóm tắt')), hint('given'),
    h(t('Lời giải')), hint('steps'), h(t('Đáp số')), hint('result')
  ]
}

export const templates = () => [
  { name: t('Ghi chép Cornell'), build: cornell },
  { name: t('Đề cương ôn tập'), build: outline },
  { name: t('Biên bản họp nhóm'), build: meeting },
  { name: t('Giải bài tập'), build: exercise }
]
