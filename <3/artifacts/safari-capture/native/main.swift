import AppKit
import SafariServices
let app = NSApplication.shared
app.setActivationPolicy(.regular)
let alert = NSAlert(); alert.messageText = "Stream Browsing"; alert.informativeText = "Enable Stream Browsing in Safari Extensions, allow the sites you want to record, and leave Private Browsing disabled. Visits are saved locally."
alert.addButton(withTitle:"Safari Extensions…"); alert.addButton(withTitle:"Close"); app.activate(ignoringOtherApps:true)
if alert.runModal() == .alertFirstButtonReturn {
    SFSafariApplication.showPreferencesForExtension(withIdentifier:"com.koopuluri.StreamBrowsing.Extension") { _ in NSApp.terminate(nil) }; app.run()
}
