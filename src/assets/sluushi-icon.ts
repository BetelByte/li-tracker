// Embed the supplied square artwork. The host loads only the frontend JS bundle.
import webp from './sluushi.webp' with { type: 'base64' }
export default `data:image/webp;base64,${webp}`
