export default function SecurityGuards() {
  // Client-side key and context-menu blocking is not security and breaks
  // accessibility, browser features, and assistive technology. Access control
  // belongs on the file host; public resources are validated before rendering.
  return null
}
