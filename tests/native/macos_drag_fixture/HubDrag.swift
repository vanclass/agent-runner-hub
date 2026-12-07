// Compiled together with DragFixture.swift in the staged Hub build only.
private var hubDragFixture: HubDragFixture?

private final class HubDragFixture {
    private let view: WKWebView
    private let cases = ["selection-default", "html-default", "html-custom", "runner-custom", "runner-default"]
    private var results: [String: [String]] = [:]
    private var failures: [String] = []
    private var nativeInput: [[String: Any]] = []

    init(_ view: WKWebView) {
        self.view = view
    }

    private func fail(_ reason: String) -> Never {
        record(["stage": "hub-blocked", "reason": reason, "failures": failures, "cases": results])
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
        // Preserve the Hub frame used in the earlier acceptance run.
        let reservedWidth: CGFloat = 125
        let width = min(target.frame.width, frame.width - reservedWidth)
        let height = min(target.frame.height, frame.height)
        guard width >= 720, height >= 475 else { fail("primary display is too small for the owned Hub window") }
        let x = frame.midX - (width - reservedWidth) / 2
        let y = frame.midY - height / 2
        target.setFrame(NSRect(x: x, y: y, width: width, height: height), display: true)
        target.orderFront(nil)
        observe("ready()") { ready in
            record(["stage": "hub-ready", "pid": getpid(), "renderer": ready])
            guard CGPreflightPostEventAccess() else { self.fail("native event posting unavailable") }
            target.makeKeyAndOrderFront(nil)
            NSApp.activate(ignoringOtherApps: true)
            self.prepareRunner()
        }
    }

    private func prepareRunner() {
        view.evaluateJavaScript("window.hubDragObservation.selectRunner()") { _, error in
            if let error { self.fail(error.localizedDescription) }
            self.after {
                self.nextCase()
            }
        }
    }

    private func nextCase() {
        guard results.count < cases.count else { return finishText() }
        let name = cases[results.count]
        failures.removeAll()
        observe("prepareCase('\(name)')") { setup in self.text(name, setup) }
    }

    private func screenPoint(_ point: NSPoint, in local: NSView) -> CGPoint {
        guard let window = local.window, let screen = NSScreen.screens.first, window.screen == screen else {
            fail("owned window left the primary display")
        }
        let position = window.convertPoint(toScreen: local.convert(point, to: nil))
        return CGPoint(x: position.x, y: screen.frame.maxY - position.y)
    }

    private func clientPoint(_ point: [String: Double], viewport: [String: Double]) -> CGPoint {
        guard let window = view.window else { fail("owned Hub window disappeared") }
        let bounds = view.bounds
        let content = view.convert(window.contentLayoutRect, from: nil).intersection(view.visibleRect)
        record(["stage": "viewport-mapping", "client": point, "viewport": viewport,
                "bounds": [bounds.minX, bounds.minY, bounds.width, bounds.height],
                "content": [content.minX, content.minY, content.width, content.height],
                "pageZoom": view.pageZoom,
                "backingScale": window.backingScaleFactor])
        guard let x = point["x"], let y = point["y"],
              let left = viewport["offsetLeft"], let top = viewport["offsetTop"],
              let width = viewport["width"], let height = viewport["height"],
              let scale = viewport["scale"],
              width.isFinite, height.isFinite, scale.isFinite, scale > 0, !content.isEmpty else {
            fail("WKWebView or renderer viewport geometry unavailable")
        }
        let relativeX = x - left
        let relativeY = y - top
        guard relativeX >= 0, relativeX < width, relativeY >= 0, relativeY < height else {
            fail("client point is outside the visible renderer viewport")
        }
        // DOM client Y grows down from the unobscured content edge.
        let zoom = view.pageZoom * CGFloat(scale)
        let dx = CGFloat(relativeX) * zoom
        let dy = CGFloat(relativeY) * zoom
        return screenPoint(NSPoint(x: content.minX + dx,
                                   y: view.isFlipped ? content.minY + dy : content.maxY - dy), in: view)
    }

    private func gesture(from start: CGPoint, to end: CGPoint,
                         captureName: String, then: @escaping (Double?, Bool) -> Void) {
        guard let target = view.window else { fail("owned Hub window disappeared") }
        let owned = Set([target.windowNumber])
        let capture = CGWindowID(exactly: target.windowNumber)
        nativeInput.removeAll()
        // AppKit may consume events inside drag tracking before local monitors see them.
        let monitor = NSEvent.addLocalMonitorForEvents(matching: [.leftMouseDown, .leftMouseDragged, .leftMouseUp]) { event in
            if event.window === target,
               event.cgEvent?.getIntegerValueField(.eventSourceUserData) == eventMarker {
                let point = event.locationInWindow
                self.nativeInput.append(["type": event.type.rawValue, "x": point.x, "y": point.y])
            }
            return event
        }
        record(["stage": "pointer-geometry", "from": [start.x, start.y], "to": [end.x, end.y]])
        DispatchQueue.global(qos: .userInitiated).async {
            var releaseAt: Double?
            var pathPosted = false
            postDrag(from: start, to: end, owned: owned, began: nil, ended: DispatchSemaphore(value: 0),
                     cancel: false, capture: capture, captureName: captureName,
                     releasePosted: { timestamp, completedPath in
                         releaseAt = timestamp
                         pathPosted = completedPath
                     })
            record(["stage": "runner-release", "postedAt": releaseAt.map { $0 as Any } ?? NSNull(),
                    "pathPosted": pathPosted])
            self.after { [releaseAt, pathPosted] in
                if let monitor { NSEvent.removeMonitor(monitor) }
                record(["stage": "appkit-local-input", "capture": captureName,
                        "monitorInstalled": monitor != nil, "observed": self.nativeInput])
                then(releaseAt, pathPosted)
            }
        }
    }

    private func text(_ name: String, _ setup: [String: Any]) {
        record(["stage": "\(name)-geometry", "renderer": setup])
        guard let geometry = setup["geometry"] as? [String: Any], let viewport = geometry["viewport"] as? [String: Double],
              let client = geometry["client"] as? [String: Double], let source = setup["source"] as? [String: Double],
              let text = setup["text"] as? String, let expected = setup["expected"] as? String,
              let initial = setup["initial"] as? String else { fail("incomplete observed composer geometry") }
        let end = clientPoint(client, viewport: viewport)
        gesture(from: clientPoint(source, viewport: viewport), to: end,
                captureName: "\(name)-hover.png") { releaseAt, pathPosted in
            self.observe("state()") { state in
                record(["stage": "\(name)-text-state", "renderer": state])
                let events = state["events"] as? [[String: Any]] ?? []
                let press = events.first { $0["type"] as? String == "pointerdown" }
                let hitSource = press.map {
                    abs(($0["x"] as? Double ?? -.infinity) - source["x"]!) <= 3
                        && abs(($0["y"] as? Double ?? -.infinity) - source["y"]!) <= 3
                } ?? false
                self.check(hitSource && press?["sourceHit"] as? Bool == true, "\(name)-trusted-source-press")
                self.check(press?["button"] as? Int == 0 && press?["buttons"] as? Int == 1
                           && press?["modified"] as? Bool == false, "\(name)-unmodified-primary-press")
                let starts = events.filter { $0["type"] as? String == "dragstart" }
                let drops = events.filter { $0["type"] as? String == "drop" }
                let ends = events.filter { $0["type"] as? String == "dragend" }
                let heldOverComposer = events.contains {
                    $0["type"] as? String == "dragover" && $0["editor"] as? Bool == true
                        && ($0["observedAt"] as? Double ?? .infinity) < (releaseAt ?? 0)
                }
                self.check(pathPosted && releaseAt != nil && heldOverComposer && ends.count == 1
                           && (ends.first?["observedAt"] as? Double ?? 0) >= (releaseAt ?? .infinity)
                           && (drops.first?["observedAt"] as? Double ?? 0) >= (releaseAt ?? .infinity),
                           "\(name)-held-through-release")
                let runner = name.hasPrefix("runner-")
                let images = starts.first?["imageCalls"] as? [[String: Any]] ?? []
                let imageMatches = name.hasSuffix("-custom") || name == "runner-default"
                    ? images.count == 1 && images.first?["tag"] as? String == "CANVAS"
                        && images.first?["suppressed"] as? Bool == (name == "runner-default")
                    : images.isEmpty
                let types = starts.first?["types"] as? [String] ?? []
                self.check(starts.count == 1 && starts.first?["sourceHit"] as? Bool == true
                           && starts.first?["defaultPrevented"] as? Bool == false
                           && starts.first?["text"] as? String == text && imageMatches
                           && (name == "selection-default" ? types.contains("text/plain") : types == ["text/plain"]),
                           "\(name)-drag-source-and-image")
                if runner {
                    self.check(starts.first?["sourceArmedAtStart"] as? Bool == true
                               && state["sourceArmed"] as? Bool == false, "\(name)-temporary-source-cleanup")
                }
                let landed = drops.first.map { drop in
                    abs((drop["x"] as? Double ?? -.infinity) - client["x"]!) <= 3
                        && abs((drop["y"] as? Double ?? -.infinity) - client["y"]!) <= 3
                } ?? false
                let edited = events.contains { $0["type"] as? String == "input" && $0["inputType"] as? String == "insertFromDrop" }
                self.check(drops.count == 1 && drops.first?["editor"] as? Bool == true && landed
                           && edited && drops.first?["text"] as? String == text
                           && state["value"] as? String == expected && state["focused"] as? Bool == true
                           && (state["nativeDrops"] as? [[String: Any]])?.isEmpty == true,
                           "\(name)-intended-insertion")
                if runner || name == "selection-default" {
                    self.check(state["selection"] as? String == text, "\(name)-preserved-selection")
                }
                guard pathPosted, releaseAt != nil else { self.fail("\(name): native gesture delivery was incomplete") }
                self.history(name, initial: initial, expected: expected, state: state)
            }
        }
    }

    private func history(_ name: String, initial: String, expected: String, state: [String: Any]) {
        guard state["focused"] as? Bool == true, state["value"] as? String == expected, key(6) else {
            check(false, "\(name)-undo-redo")
            return finishCase(name)
        }
        after(0.3) {
            self.observe("state()") { undo in
                let undone = undo["value"] as? String == initial
                guard self.key(16) else {
                    self.check(false, "\(name)-undo-redo")
                    return self.finishCase(name)
                }
                self.after(0.3) {
                    self.observe("state()") { redo in
                        record(["stage": "\(name)-history-state", "undo": undo, "redo": redo])
                        self.check(undone && redo["value"] as? String == expected, "\(name)-undo-redo")
                        self.finishCase(name)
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

    private func finishCase(_ name: String) {
        results[name] = failures
        nextCase()
    }

    private func finishText() {
        let passingRunnerCases = cases.filter { $0.hasPrefix("runner-") && results[$0]?.isEmpty == true }
        let result: [String: Any] = ["stage": "core-text", "passed": !passingRunnerCases.isEmpty,
                                     "cases": results, "passingRunnerCases": passingRunnerCases]
        record(result)
        do {
            try JSONSerialization.data(withJSONObject: result, options: [.sortedKeys])
                .write(to: URL(fileURLWithPath: "core-result.json"), options: [.atomic])
        } catch { fail("core evidence could not be saved: \(error.localizedDescription)") }
        record(["stage": "escape", "status": "unverified",
                "reason": "the comparison does not perform the separate cancellation gesture"])
        record(["stage": "external-preview", "status": "unverified",
                "reason": "owned Hub window captures do not show the full compositor preview in an external app"])
        exit(0)
    }
}

@_cdecl("run_actual_hub_drag_fixture")
public func runActualHubDragFixture(_ pointer: UnsafeMutableRawPointer) {
    let view = Unmanaged<WKWebView>.fromOpaque(pointer).takeUnretainedValue()
    hubDragFixture = HubDragFixture(view)
    hubDragFixture?.start()
}
