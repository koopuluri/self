import AppKit
import ApplicationServices
import ScreenCaptureKit
import ImageIO
import UniformTypeIdentifiers

// LaunchServices starts this service-owned app as the responsible process.
// Each invocation gets a private temporary directory and performs one action.
struct Request: Decodable { let action: String; let x, y: Int?; let text: String? }
struct Failure: LocalizedError { let message: String; var errorDescription: String? { message } }
@main struct Computer {
 static func main() async {
  guard CommandLine.arguments.count == 2 else { return }
  let dir = URL(fileURLWithPath: CommandLine.arguments[1]); var reply: [String: Any]
  do {
   let r = try JSONDecoder().decode(Request.self, from: Data(contentsOf: dir.appendingPathComponent("request")))
   let screen = CGMainDisplayID(), bounds = CGDisplayBounds(screen)
   switch r.action {
   case "status": reply = ["screen": CGPreflightScreenCaptureAccess(), "input": AXIsProcessTrusted()]
   case "screenshot":
    guard CGPreflightScreenCaptureAccess() else { throw Failure(message:"Enable Screen Recording for π.") }
    let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
    guard let display = content.displays.first(where: { $0.displayID == screen }) else { throw Failure(message:"Main display unavailable.") }
    let config = SCStreamConfiguration(); config.width = Int(bounds.width); config.height = Int(bounds.height); config.capturesAudio = false
    let image = try await SCScreenshotManager.captureImage(contentFilter: SCContentFilter(display: display, excludingWindows: []), configuration: config)
    guard let dest = CGImageDestinationCreateWithURL(dir.appendingPathComponent("image") as CFURL, UTType.jpeg.identifier as CFString, 1, nil) else { throw Failure(message:"Cannot create image.") }; CGImageDestinationAddImage(dest, image, nil); guard CGImageDestinationFinalize(dest) else { throw Failure(message:"Capture failed.") }; reply = ["ok":true]
   case "click", "type", "return":
    guard AXIsProcessTrusted() else { throw Failure(message:"Enable Accessibility for π.") }
    if r.action == "click" {
     guard let x = r.x, let y = r.y, bounds.contains(CGPoint(x:x,y:y)) else { throw Failure(message:"Point outside main display.") }
     for type in [CGEventType.leftMouseDown,.leftMouseUp] { guard let event = CGEvent(mouseEventSource:nil,mouseType:type,mouseCursorPosition:CGPoint(x:x,y:y),mouseButton:.left) else { throw Failure(message:"Input unavailable.") }; event.post(tap:.cghidEventTap) }
    } else {
     let text = r.text ?? ""; guard r.action != "type" || (!text.isEmpty && text.utf16.count <= 2048) else { throw Failure(message:"Expected 1–2048 UTF-16 units.") }
     for chunk in (r.action == "type" ? text.map(String.init) : [""]) { for down in [true,false] { guard let e = CGEvent(keyboardEventSource:nil, virtualKey:r.action == "return" ? 36 : 0,keyDown:down) else { throw Failure(message:"Input unavailable.") }; if !chunk.isEmpty { let units = Array(chunk.utf16); e.keyboardSetUnicodeString(stringLength:units.count, unicodeString:units) }; e.post(tap:.cghidEventTap) } }
    }; reply = ["ok":true]
   default: throw Failure(message:"Unknown action.")
   }
  } catch { reply = ["error":error.localizedDescription] }
  try? JSONSerialization.data(withJSONObject:reply).write(to:dir.appendingPathComponent("reply"),options:.atomic)
 }
}
