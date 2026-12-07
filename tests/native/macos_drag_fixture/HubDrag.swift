// Compiled together with DragFixture.swift in the staged Hub build only.
private var hubDragFixture: HubDragFixture?

private final class HubDragFixture {
    private let view: WKWebView
    private let sourceWindow = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 125, height: 140),
                                        styleMask: [.titled], backing: .buffered, defer: false)
    private let source = DragSource(frame: NSRect(x: 32, y: 35, width: 65, height: 70))
    private var failures: [String] = []
    private var coreFinished = false
    private var appKitOperation: NSDragOperation?
    private var owner = ""
    private var singlePaths: [String] = []
    private var runnerPaths: [String] = []

    init(_ view: WKWebView) {
        self.view = view
        sourceWindow.title = "Hub drag experiment source"
        sourceWindow.contentView?.addSubview(source)
    }

    private func fail(_ reason: String) -> Never {
        if coreFinished {
            record(["stage": "escape", "status": "unverified", "reason": reason])
            exit(failures.isEmpty ? 0 : 1)
        }
        record(["stage": "hub-blocked", "reason": reason, "failures": failures])
        exit(1)
    }

    private func check(_ condition: Bool, _ name: String) {
        if !condition { failures.append(name) }
        record(["stage": name, "passed": condition])
    }

    private func observe(_ expression: String, timeout: TimeInterval = 12,
                         then: @escaping ([String: Any]) -> Void) {
        let deadline = Date().addingTimeInterval(timeout)
        var pending = "renderer observation module unavailable"
        func read() {
            view.evaluateJavaScript("window.hubDragObservation?." + expression + " ?? null") { value, error in
                if let error { self.fail("\(expression): \(error.localizedDescription)") }
                if let observation = value as? [String: Any] {
                    if let error = observation["error"] as? String { self.fail("\(expression): \(error)") }
                    if let reason = observation["pending"] as? String {
                        pending = reason
                    } else {
                        then(observation)
                        return
                    }
                }
                if Date() < deadline {
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { read() }
                } else { self.fail("timed out observing \(expression): \(pending)") }
            }
        }
        read()
    }

    private func after(_ seconds: TimeInterval = 0.7, _ action: @escaping () -> Void) {
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: action)
    }

    func start() {
        guard let target = view.window else { fail("owned Hub window unavailable") }
        guard let screen = NSScreen.screens.first else { fail("primary display unavailable") }
        let frame = screen.visibleFrame.insetBy(dx: 8, dy: 8)
        let width = min(target.frame.width, frame.width - sourceWindow.frame.width)
        let height = min(target.frame.height, frame.height)
        guard width >= 720, height >= 475 else { fail("primary display is too small for both owned windows") }
        let x = frame.midX - (width + sourceWindow.frame.width) / 2
        let y = frame.midY - height / 2
        target.setFrame(NSRect(x: x + sourceWindow.frame.width, y: y, width: width, height: height), display: true)
        sourceWindow.setFrameOrigin(NSPoint(x: x, y: y + height / 2 - sourceWindow.frame.height / 2))
        target.orderFront(nil)
        observe("ready()") { ready in
            record(["stage": "hub-ready", "pid": getpid(), "renderer": ready])
            guard let owner = ready["tab"] as? String else { self.fail("Runner tab owner unavailable") }
            guard CGPreflightPostEventAccess() else { self.fail("native event posting unavailable") }
            self.owner = owner
            self.sourceWindow.orderFront(nil)
            target.makeKeyAndOrderFront(nil)
            NSApp.activate(ignoringOtherApps: true)
            self.surface("single-entry")
        }
    }

    private func surface(_ name: String) {
        view.evaluateJavaScript("window.hubDragObservation.selectSurface('\(name)')") { _, error in
            if let error { self.fail(error.localizedDescription) }
            self.after {
                self.observe("prepare('\(name)')") { setup in self.text(name, setup) }
            }
        }
    }

    private func screenPoint(_ point: NSPoint, in local: NSView) -> CGPoint {
        guard let window = local.window, let screen = NSScreen.screens.first, window.screen == screen else {
            fail("owned window left the primary display")
        }
        let position = window.convertPoint(toScreen: local.convert(point, to: nil))
        return CGPoint(x: position.x, y: screen.frame.maxY - position.y)
    }

    private func clientPoint(_ point: [String: Double], viewport: [String: Double]) -> CGPoint {
        let bounds = view.bounds
        record(["stage": "viewport-mapping", "client": point, "viewport": viewport,
                "bounds": [bounds.minX, bounds.minY, bounds.width, bounds.height],
                "visibleSize": [view.visibleRect.width, view.visibleRect.height],
                "pageZoom": view.pageZoom,
                "backingScale": view.window?.backingScaleFactor ?? 0])
        guard let x = point["x"], let y = point["y"],
              let left = viewport["offsetLeft"], let top = viewport["offsetTop"],
              let width = viewport["width"], let height = viewport["height"],
              width.isFinite, height.isFinite, width > 0, height > 0, !bounds.isEmpty else {
            fail("WKWebView or renderer viewport geometry unavailable")
        }
        let relativeX = x - left
        let relativeY = y - top
        guard relativeX >= 0, relativeX < width, relativeY >= 0, relativeY < height else {
            fail("client point is outside the visible renderer viewport")
        }
        // Map CSS coordinates into AppKit points before converting to the screen.
        let dx = CGFloat(relativeX / width) * bounds.width
        let dy = CGFloat(relativeY / height) * bounds.height
        return screenPoint(NSPoint(x: bounds.minX + dx,
                                   y: view.isFlipped ? bounds.minY + dy : bounds.maxY - dy), in: view)
    }

    private func gesture(from start: CGPoint, to end: CGPoint, fromAppKit: Bool,
                         escape: Bool = false, captureName: String? = nil, then: @escaping (Bool) -> Void) {
        guard let target = view.window else { fail("owned Hub window disappeared") }
        let began = fromAppKit ? DispatchSemaphore(value: 0) : nil
        let ended = DispatchSemaphore(value: 0)
        appKitOperation = nil
        source.began = { began?.signal() }
        source.ended = { operation in
            record(["stage": "appkit-drag-ended", "operation": operation.rawValue])
            self.appKitOperation = operation
            ended.signal()
        }
        let owned = Set([sourceWindow.windowNumber, target.windowNumber])
        let capture = captureName.flatMap { _ in CGWindowID(exactly: target.windowNumber) }
        record(["stage": "pointer-geometry", "from": [start.x, start.y], "to": [end.x, end.y]])
        DispatchQueue.global(qos: .userInitiated).async {
            var endedWhileHeld = false
            postDrag(from: start, to: end, owned: owned, began: began, ended: ended,
                     cancel: escape, capture: capture, captureName: captureName ?? "textarea-hover.png",
                     escapeObserved: { endedWhileHeld = $0 })
            let observation = endedWhileHeld
            self.after { then(observation) }
        }
    }

    private func text(_ name: String, _ setup: [String: Any]) {
        record(["stage": "\(name)-geometry", "renderer": setup])
        guard let geometry = setup["geometry"] as? [String: Any], let viewport = geometry["viewport"] as? [String: Double],
              let client = geometry["client"] as? [String: Double], let source = setup["source"] as? [String: Double],
              let text = setup["text"] as? String, let expected = setup["expected"] as? String,
              let initial = setup["initial"] as? String else { fail("incomplete observed composer geometry") }
        let end = clientPoint(client, viewport: viewport)
        gesture(from: clientPoint(source, viewport: viewport), to: end, fromAppKit: false,
                captureName: "\(name)-hover.png") { _ in
            self.observe("state()") { state in
                record(["stage": "\(name)-text-state", "renderer": state])
                let events = state["events"] as? [[String: Any]] ?? []
                let starts = events.filter { $0["type"] as? String == "dragstart" }
                let drops = events.filter { $0["type"] as? String == "drop" }
                let landed = drops.first.map { drop in
                    abs((drop["x"] as? Double ?? -.infinity) - client["x"]!) <= 3
                        && abs((drop["y"] as? Double ?? -.infinity) - client["y"]!) <= 3
                } ?? false
                self.check(starts.count == 1 && starts.first?["text"] as? String == text
                           && starts.first?["types"] as? [String] == ["text/plain"]
                           && drops.count == 1 && drops.first?["editor"] as? Bool == true && landed
                           && state["value"] as? String == expected && state["focused"] as? Bool == true
                           && state["selection"] as? String == text
                           && (state["nativeDrops"] as? [[String: Any]])?.isEmpty == true,
                           "\(name)-intended-insertion-and-selection")
                self.history(name, initial: initial, expected: expected, point: end, state: state)
            }
        }
    }

    private func history(_ name: String, initial: String, expected: String, point: CGPoint, state: [String: Any]) {
        guard state["focused"] as? Bool == true, state["value"] as? String == expected, key(6) else {
            check(false, "\(name)-undo-redo")
            return mixed(name, at: point, before: state)
        }
        after(0.3) {
            self.observe("state()") { undo in
                let undone = undo["value"] as? String == initial
                guard self.key(16) else {
                    self.check(false, "\(name)-undo-redo")
                    return self.mixed(name, at: point, before: undo)
                }
                self.after(0.3) {
                    self.observe("state()") { redo in
                        record(["stage": "\(name)-history-state", "undo": undo, "redo": redo])
                        self.check(undone && redo["value"] as? String == expected, "\(name)-undo-redo")
                        self.mixed(name, at: point, before: redo)
                    }
                }
            }
        }
    }

    private func key(_ code: CGKeyCode) -> Bool {
        guard NSWorkspace.shared.frontmostApplication?.processIdentifier == getpid(),
              view.window?.isKeyWindow == true,
              let source = CGEventSource(stateID: .combinedSessionState),
              let down = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: true),
              let up = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: false) else { return false }
        for event in [down, up] {
            event.flags = .maskControl
            event.setIntegerValueField(.eventSourceUserData, value: eventMarker)
            event.post(tap: .cghidEventTap)
        }
        return true
    }

    private func mixed(_ name: String, at point: CGPoint, before: [String: Any]) {
        let root = URL(fileURLWithPath: FileManager.default.currentDirectoryPath).appendingPathComponent(name)
        let urls = ["a file.txt", "folder", "café.txt"].map { root.appendingPathComponent($0) }
        do {
            try FileManager.default.createDirectory(at: root, withIntermediateDirectories: false)
            try FileManager.default.createDirectory(at: urls[1], withIntermediateDirectories: false)
            for file in [urls[0], urls[2]] { try Data("fixture".utf8).write(to: file) }
        } catch { fail(error.localizedDescription) }
        let paths = urls.map(\.path)
        record(["stage": "\(name)-expected-native-paths", "paths": paths])
        source.makeItems = { (urls.map { $0 as NSURL } as [NSPasteboardWriting]) + [NSString(string: fixtureText)] }
        let start = screenPoint(NSPoint(x: source.bounds.midX, y: source.bounds.midY), in: source)
        gesture(from: start, to: point, fromAppKit: true) { _ in
            self.observe("state()") { after in
                record(["stage": "\(name)-mixed-state", "renderer": after])
                let native = after["nativeDrops"] as? [[String: Any]] ?? []
                let owner = name == "runner" ? self.owner : name
                let afterEvents = after["events"] as? [[String: Any]] ?? []
                let beforeEvents = before["events"] as? [[String: Any]] ?? []
                self.check(self.appKitOperation == .copy && native.count == 1 && native.first?["paths"] as? [String] == paths
                           && after["paths"] as? [String] == paths && after["owner"] as? String == owner
                           && after["value"] as? String == before["value"] as? String
                           && afterEvents.filter { $0["type"] as? String == "drop" }.count
                              == beforeEvents.filter { $0["type"] as? String == "drop" }.count
                           && (before["paths"] as? [String])?.isEmpty == true,
                           "\(name)-mixed-original-paths-and-owner")
                if name == "single-entry" {
                    self.singlePaths = paths
                    self.view.window?.makeKeyAndOrderFront(nil)
                    self.surface("runner")
                } else {
                    self.runnerPaths = paths
                    self.owners()
                }
            }
        }
    }

    private func owners() {
        view.evaluateJavaScript("window.hubDragObservation.selectSurface('single-entry')") { _, error in
            if let error { self.fail(error.localizedDescription) }
            self.after(0.3) {
                self.observe("state()") { single in
                    self.view.evaluateJavaScript("window.hubDragObservation.selectSurface('runner')") { _, error in
                        if let error { self.fail(error.localizedDescription) }
                        self.after(0.3) {
                            self.observe("state()") { runner in
                                self.check(single["owner"] as? String == "single-entry"
                                           && single["paths"] as? [String] == self.singlePaths
                                           && runner["owner"] as? String == self.owner
                                           && runner["paths"] as? [String] == self.runnerPaths,
                                           "attachment-owners-after-navigation")
                                let result: [String: Any] = ["stage": "core-coexistence", "passed": self.failures.isEmpty,
                                                             "failures": self.failures]
                                record(result)
                                do {
                                    try JSONSerialization.data(withJSONObject: result, options: [.sortedKeys])
                                        .write(to: URL(fileURLWithPath: "core-result.json"), options: [.atomic])
                                } catch { self.fail("core evidence could not be saved: \(error.localizedDescription)") }
                                self.coreFinished = true
                                record(["stage": "external-preview", "status": "unverified",
                                        "reason": "owned Hub window captures do not show the full compositor preview in an external app"])
                                // Read the current textarea location again after navigation.
                                self.observe("target()") { target in self.escape(target, before: runner) }
                            }
                        }
                    }
                }
            }
        }
    }

    private func escape(_ geometry: [String: Any], before: [String: Any]) {
        guard let viewport = geometry["viewport"] as? [String: Double],
              let client = geometry["client"] as? [String: Double] else { fail("Escape target geometry unavailable") }
        source.makeItems = { [NSString(string: fixtureText)] }
        let start = screenPoint(NSPoint(x: source.bounds.midX, y: source.bounds.midY), in: source)
        gesture(from: start, to: clientPoint(client, viewport: viewport), fromAppKit: true, escape: true) { held in
            self.observe("state()") { after in
                let unchanged = before["value"] as? String == after["value"] as? String
                    && before["paths"] as? [String] == after["paths"] as? [String]
                    && (before["nativeDrops"] as? [[String: Any]])?.count == (after["nativeDrops"] as? [[String: Any]])?.count
                let cancelled = held && self.appKitOperation == NSDragOperation() && unchanged
                record(["stage": "escape", "status": cancelled ? "verified" : "unverified",
                        "endedWhileHeld": held, "unchanged": unchanged, "renderer": after])
                exit(self.failures.isEmpty ? 0 : 1)
            }
        }
    }
}

@_cdecl("run_actual_hub_drag_fixture")
public func runActualHubDragFixture(_ pointer: UnsafeMutableRawPointer) {
    let view = Unmanaged<WKWebView>.fromOpaque(pointer).takeUnretainedValue()
    hubDragFixture = HubDragFixture(view)
    hubDragFixture?.start()
}
