import AppKit

final class Fixture: NSObject, NSApplicationDelegate {
    var window: NSWindow!
    let field = NSTextField(frame: NSRect(x: 24, y: 100, width: 280, height: 28))
    func applicationDidFinishLaunching(_ notification: Notification) {
        window = NSWindow(contentRect: NSRect(x: 100, y: 100, width: 340, height: 190), styleMask: [.titled, .closable], backing: .buffered, defer: false)
        window.title = "ZenCode Cua Driver Test"
        field.setAccessibilityLabel("ZenCodeInput")
        window.contentView!.addSubview(field)
        let button = NSButton(title: "ZenCodeConfirm", target: self, action: #selector(confirm))
        button.frame = NSRect(x: 24, y: 40, width: 180, height: 32)
        window.contentView!.addSubview(button)
        window.orderFrontRegardless()
        let data = "\(ProcessInfo.processInfo.processIdentifier),\(window.windowNumber)"
        try! data.write(toFile: CommandLine.arguments[1], atomically: true, encoding: .utf8)
    }
    @objc func confirm() {
        try! field.stringValue.write(toFile: CommandLine.arguments[2], atomically: true, encoding: .utf8)
    }
}
let application = NSApplication.shared
application.setActivationPolicy(.accessory)
let fixture = Fixture()
application.delegate = fixture
application.run()
