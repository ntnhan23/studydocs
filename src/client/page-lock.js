import { profileId } from './prefs.js'

// Khoá mềm: chỉ máy đã đặt khoá tiếp tục sửa. Chủ phòng và người tạo đều mở khoá được.
export function isViewer (meta) {
  const lock = meta.get('pageLock')
  return typeof lock?.id === 'string' && lock.id !== profileId
}
