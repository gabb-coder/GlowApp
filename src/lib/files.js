// What people may upload, the same as the limits on the file stores.
export const FILES = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }
// The words for what is wrong with a file, or nothing.
export const badFile = (file) => (!FILES[file.type] ? 'wrongFile' : file.size > 10 * 1024 * 1024 ? 'bigFile' : '')
