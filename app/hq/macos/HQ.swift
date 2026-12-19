// The HQ Mac app: a native window around http://localhost:<port> (the HQ server runs as a LaunchAgent).
// Its name, port and LaunchAgent label come from Info.plist (HQName, HQPort, HQLabel), which build-app.sh writes from hq.config.json.
// Dock badge = DMs + comments waiting for a reply + posts waiting for review.
import Cocoa
import WebKit

let INFO = Bundle.main.infoDictionary ?? [:]
let NAME = INFO["HQName"] as? String ?? "HQ"
let PORT = Int(INFO["HQPort"] as? String ?? "") ?? 4848
let LABEL = INFO["HQLabel"] as? String ?? "com.hqstarter.myhq"
let HQ = URL(string: "http://localhost:\(PORT)/")!
let BAR: CGFloat = 64 // height of the HQ's top bar, in points

// The page covers the whole window (full-bleed, like Netflix), so there's no title bar to grab.
// The page reports where its top-bar buttons are; the window catches a press anywhere else in the top bar
// (before WebKit sees it) and drags itself, and a double-click zooms or minimises, following the Mac's setting.
final class HQWindow: NSWindow {
    var noDrag: [CGRect] = []   // top-bar buttons, links and open menus, in page coordinates (top-left origin)
    var dragEnabled = true      // false while a sheet or dialog covers the page

    override func sendEvent(_ event: NSEvent) {
        if event.type == .leftMouseDown, dragEnabled, !styleMask.contains(.fullScreen), let content = contentView {
            let p = event.locationInWindow
            let fromTop = content.bounds.height - p.y
            let pt = CGPoint(x: p.x, y: fromTop)
            let onButton = noDrag.contains { $0.insetBy(dx: -2, dy: -2).contains(pt) }
            let onWindowButtons = p.x < 84 // red / yellow / green
            if fromTop >= 0, fromTop <= BAR, !onButton, !onWindowButtons {
                if event.clickCount == 2 {
                    switch UserDefaults.standard.string(forKey: "AppleActionOnDoubleClick") ?? "Maximize" {
                    case "Minimize": miniaturize(nil)
                    case "None": break
                    default: zoom(nil)
                    }
                } else {
                    performDrag(with: event)
                }
                return
            }
        }
        super.sendEvent(event)
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    var window: HQWindow!
    var web: WKWebView!
    var badgeTimer: Timer?
    var startURL = HQ // after a restart (--restore): the page you were on

    func applicationDidFinishLaunching(_ n: Notification) {
        buildMenu()
        if CommandLine.arguments.contains("--restore"), let s = UserDefaults.standard.string(forKey: "lastURL"),
           let u = URL(string: s), u.host == "localhost", u.port == PORT { startURL = u }
        let cfg = WKWebViewConfiguration()
        cfg.websiteDataStore = .default()
        cfg.preferences.setValue(true, forKey: "developerExtrasEnabled")
        // Let the page know it runs inside the Mac app (it leaves room for the window buttons and reports its bar).
        cfg.userContentController.addUserScript(WKUserScript(source: "document.documentElement.classList.add('in-mac-app')", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        cfg.userContentController.add(self, name: "hqBar")
        cfg.userContentController.add(self, name: "hqClip") // page → Mac clipboard (e.g. the Edits project name)
        web = WKWebView(frame: .zero, configuration: cfg)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.setValue(false, forKey: "drawsBackground")
        web.allowsBackForwardNavigationGestures = true

        window = HQWindow(contentRect: NSRect(x: 0, y: 0, width: 1440, height: 920),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
                          backing: .buffered, defer: false)
        window.title = NAME
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        window.backgroundColor = NSColor(red: 0.027, green: 0.039, blue: 0.071, alpha: 1)
        window.minSize = NSSize(width: 980, height: 640)
        window.contentView = web
        window.center()
        window.setFrameAutosaveName("\(LABEL).main")
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        placeWindowButtons()
        for name in [NSWindow.didResizeNotification, NSWindow.didEndLiveResizeNotification, NSWindow.didExitFullScreenNotification, NSWindow.didBecomeKeyNotification] {
            NotificationCenter.default.addObserver(forName: name, object: window, queue: .main) { [weak self] _ in self?.placeWindowButtons() }
        }

        loadWhenReady(attempt: 0)
        badgeTimer = Timer.scheduledTimer(withTimeInterval: 60, repeats: true) { [weak self] _ in self?.updateBadge() }
    }

    // Centre the red / yellow / green buttons vertically in the 64pt top bar.
    func placeWindowButtons() {
        guard let close = window.standardWindowButton(.closeButton),
              let mini = window.standardWindowButton(.miniaturizeButton),
              let zoom = window.standardWindowButton(.zoomButton),
              let bar = close.superview?.superview, !window.styleMask.contains(.fullScreen) else { return }
        var f = bar.frame
        f.size.height = BAR
        f.origin.y = window.frame.height - BAR
        bar.frame = f
        for (i, b) in [close, mini, zoom].enumerated() {
            var bf = b.frame
            bf.origin.x = 20 + CGFloat(i) * 20
            bf.origin.y = (BAR - bf.height) / 2
            b.frame = bf
        }
    }

    // Messages from the page: where the top-bar buttons are, and whether a sheet is open.
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
        if m.name == "hqClip", let text = m.body as? String {
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(text, forType: .string)
            return
        }
        guard m.name == "hqBar", let body = m.body as? [String: Any] else { return }
        window.dragEnabled = body["enabled"] as? Bool ?? true
        window.noDrag = (body["rects"] as? [[Double]] ?? []).compactMap { r in r.count == 4 ? CGRect(x: r[0], y: r[1], width: r[2], height: r[3]) : nil }
    }

    // The server may still be starting right after login: wait for it, and nudge launchd if needed.
    func loadWhenReady(attempt: Int) {
        var req = URLRequest(url: HQ.appendingPathComponent("api/dashboard"))
        req.timeoutInterval = 2
        URLSession.shared.dataTask(with: req) { _, resp, _ in
            DispatchQueue.main.async {
                if (resp as? HTTPURLResponse)?.statusCode == 200 {
                    self.web.load(URLRequest(url: self.startURL))
                    self.startURL = HQ
                    self.updateBadge()
                } else {
                    if attempt == 0 { self.showWaiting() }
                    if attempt == 2 {
                        let p = Process()
                        p.launchPath = "/bin/launchctl"
                        p.arguments = ["kickstart", "gui/\(getuid())/\(LABEL)"]
                        try? p.run()
                    }
                    DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) { self.loadWhenReady(attempt: attempt + 1) }
                }
            }
        }.resume()
    }

    func showWaiting(_ text: String = "Starting \(NAME)…") {
        web.loadHTMLString("""
        <html><body style="margin:0;height:100vh;display:grid;place-items:center;background:#070A12;color:#69748C;font:500 14px -apple-system">
        <div style="text-align:center"><div style="width:28px;height:28px;margin:0 auto 14px;border:3px solid #1E2A44;border-top-color:#3B82F6;border-radius:50%;animation:s 1s linear infinite"></div>\(text)</div>
        <style>@keyframes s{to{transform:rotate(360deg)}}</style></body></html>
        """, baseURL: nil)
    }

    func updateBadge() {
        URLSession.shared.dataTask(with: HQ.appendingPathComponent("api/dashboard")) { data, _, _ in
            guard let data = data, let j = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let needs = j["needs"] as? [String: Any] else { return }
            let n = (needs["comments"] as? Int ?? 0) + (needs["dms"] as? Int ?? 0) + ((needs["review"] as? [Any])?.count ?? 0)
            DispatchQueue.main.async { NSApp.dockTile.badgeLabel = n > 0 ? String(n) : nil }
        }.resume()
    }

    // Links to Instagram, Meta, Drive… open in the default browser. The HQ itself stays in the window.
    func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if let url = a.request.url, let host = url.host, host != "localhost", host != "127.0.0.1", a.navigationType == .linkActivated || a.targetFrame == nil {
            if host.hasSuffix("instagram.com") && url.path.hasPrefix("/oauth") { decisionHandler(.allow); return }
            NSWorkspace.shared.open(url); decisionHandler(.cancel); return
        }
        decisionHandler(.allow)
    }
    func webView(_ w: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures f: WKWindowFeatures) -> WKWebView? {
        if let url = a.request.url { NSWorkspace.shared.open(url) }
        return nil
    }
    // File picker for "Add files".
    func webView(_ w: WKWebView, runOpenPanelWith p: WKOpenPanelParameters, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = p.allowsMultipleSelection
        panel.canChooseDirectories = false
        panel.beginSheetModal(for: window) { r in completionHandler(r == .OK ? panel.urls : nil) }
    }
    // alert() / confirm() from the page.
    func webView(_ w: WKWebView, runJavaScriptAlertPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let a = NSAlert(); a.messageText = m; a.addButton(withTitle: "OK")
        a.beginSheetModal(for: window) { _ in completionHandler() }
    }
    func webView(_ w: WKWebView, runJavaScriptConfirmPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let a = NSAlert(); a.messageText = m; a.addButton(withTitle: "OK"); a.addButton(withTitle: "Cancel")
        a.beginSheetModal(for: window) { r in completionHandler(r == .alertFirstButtonReturn) }
    }
    func webView(_ w: WKWebView, didFail n: WKNavigation!, withError e: Error) { loadWhenReady(attempt: 1) }
    func webView(_ w: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError e: Error) { loadWhenReady(attempt: 1) }

    func applicationShouldHandleReopen(_ s: NSApplication, hasVisibleWindows v: Bool) -> Bool {
        if !v { window.makeKeyAndOrderFront(nil) }
        return true
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ s: NSApplication) -> Bool { false }

    // Remember the page, so a restart (or the next launch with --restore) opens where you were.
    func saveURL() {
        if let u = web?.url, u.host == "localhost" { UserDefaults.standard.set(u.absoluteString, forKey: "lastURL") }
    }
    func applicationWillTerminate(_ n: Notification) { saveURL() }

    // <App> → Restart <App> (⌥⌘R): bin/restart.sh builds what changed, restarts the server and reopens
    // this window on the same page. It runs on its own, so it carries on after this app quits.
    @objc func restartHQ() {
        guard let root = Bundle.main.object(forInfoDictionaryKey: "HQRoot") as? String else { return }
        saveURL()
        showWaiting("Restarting \(NAME)…")
        let p = Process()
        p.launchPath = "/bin/bash"
        p.arguments = ["-c", "nohup \"$0\" --open >> \"$1\" 2>&1 &", root + "/bin/restart.sh", root + "/data/restart.log"]
        try? p.run()
        // If the restart failed (e.g. the screens didn't build), don't leave the spinner up.
        DispatchQueue.main.asyncAfter(deadline: .now() + 90) { [weak self] in self?.loadWhenReady(attempt: 0) }
    }

    @objc func reload() { web.reload() }
    @objc func home() { web.load(URLRequest(url: HQ)) }
    @objc func openInBrowser() { NSWorkspace.shared.open(web.url ?? HQ) }

    func buildMenu() {
        let main = NSMenu()
        func item(_ t: String, _ a: Selector?, _ k: String, _ m: NSEvent.ModifierFlags = .command) -> NSMenuItem {
            let i = NSMenuItem(title: t, action: a, keyEquivalent: k); i.keyEquivalentModifierMask = m; return i
        }
        let app = NSMenu()
        app.addItem(item("About \(NAME)", #selector(NSApplication.orderFrontStandardAboutPanel(_:)), ""))
        app.addItem(.separator())
        app.addItem(item("Restart \(NAME)", #selector(restartHQ), "r", [.command, .option]))
        app.addItem(.separator())
        app.addItem(item("Hide \(NAME)", #selector(NSApplication.hide(_:)), "h"))
        app.addItem(item("Quit \(NAME)", #selector(NSApplication.terminate(_:)), "q"))
        let edit = NSMenu(title: "Edit")
        edit.addItem(item("Undo", Selector(("undo:")), "z"))
        edit.addItem(item("Redo", Selector(("redo:")), "z", [.command, .shift]))
        edit.addItem(.separator())
        edit.addItem(item("Cut", #selector(NSText.cut(_:)), "x"))
        edit.addItem(item("Copy", #selector(NSText.copy(_:)), "c"))
        edit.addItem(item("Paste", #selector(NSText.paste(_:)), "v"))
        edit.addItem(item("Select All", #selector(NSText.selectAll(_:)), "a"))
        let view = NSMenu(title: "View")
        view.addItem(item("Reload", #selector(reload), "r"))
        view.addItem(item("Home", #selector(home), "0"))
        view.addItem(item("Open in Browser", #selector(openInBrowser), "o", [.command, .shift]))
        view.addItem(item("Toggle Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control]))
        let win = NSMenu(title: "Window")
        win.addItem(item("Minimize", #selector(NSWindow.miniaturize(_:)), "m"))
        win.addItem(item("Close", #selector(NSWindow.performClose(_:)), "w"))
        for (t, m) in [(NAME, app), ("Edit", edit), ("View", view), ("Window", win)] {
            let top = NSMenuItem(title: t, action: nil, keyEquivalent: ""); top.submenu = m; main.addItem(top)
        }
        NSApp.mainMenu = main
        NSApp.windowsMenu = win
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
