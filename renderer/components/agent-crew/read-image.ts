/** A picked, dropped or pasted image as the upload channel wants it, plus a preview URL. */
export function readImageFile(file: File): Promise<{ dataBase64: string; url: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const url = String(reader.result ?? '')
      const comma = url.indexOf(',')
      resolve({ dataBase64: comma >= 0 ? url.slice(comma + 1) : '', url })
    }
    reader.onerror = () => reject(reader.error ?? new Error(`無法讀取檔案：${file.name}`))
    reader.readAsDataURL(file)
  })
}
