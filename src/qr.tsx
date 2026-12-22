import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
export function QR({ text, label }: { text: string; label: string }) { const [svg, set] = useState(''); useEffect(() => { void QRCode.toString(text, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }).then(set); }, [text]); return <div className="qr" role="img" aria-label={label} dangerouslySetInnerHTML={{ __html: svg }} />; }
