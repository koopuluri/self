import SafariServices
import AppKit
import CoreGraphics

@objc(CaptureHandler) final class CaptureHandler: NSObject, NSExtensionRequestHandling {
    func beginRequest(with context: NSExtensionContext) {
        var ok = false
        if let input = context.inputItems.first as? NSExtensionItem,
           let msg = input.userInfo?[SFExtensionMessageKey] as? [String:Any], let action = msg["action"] as? String {
            if action == "probe" {
                if let session = CGSessionCopyCurrentDictionary() as? [String:Any] {
                    ok = NSWorkspace.shared.frontmostApplication?.bundleIdentifier == "com.apple.Safari" &&
                        session["CGSSessionScreenIsLocked"] as? Bool != true && session[kCGSessionOnConsoleKey as String] as? Bool == true
                }
            } else if ["save","discard"].contains(action), let record = msg["record"],
                      let path = Bundle.main.object(forInfoDictionaryKey:"CaptureDirectory") as? String {
                do { try writeRecord(action, record, directory:URL(fileURLWithPath:path,isDirectory:true)); ok = true } catch { ok = false }
            }
        }
        let response = NSExtensionItem(); response.userInfo = [SFExtensionMessageKey:["ok":ok]]
        context.completeRequest(returningItems:[response])
    }
}
