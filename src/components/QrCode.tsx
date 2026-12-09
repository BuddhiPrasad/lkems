import QRCode from 'qrcode'
import { useEffect, useState } from 'react'

/** Renders a QR code for a value (we encode random, unguessable tokens, never raw ids). */
export function QrCode({ value, size = 200 }: { value: string; size?: number }) {
  const [src, setSrc] = useState<string>()
  useEffect(() => {
    QRCode.toDataURL(value, { width: size, margin: 1 }).then(setSrc)
  }, [value, size])
  return src ? <img src={src} width={size} height={size} alt="QR code" /> : <div style={{ width: size, height: size }} />
}
