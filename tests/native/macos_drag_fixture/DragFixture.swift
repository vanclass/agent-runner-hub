import AppKit
import ApplicationServices
import Darwin
import ImageIO
import ScreenCaptureKit
import WebKit

private let fixtureText = "drag café"
private let eventMarker: Int64 = 531
private var fixture: DragFixture?

private func record(_ values: [String: Any]) {
    let data = try! JSONSerialization.data(withJSONObject: values, options: [.sortedKeys])
    print("DRAG_FIXTURE " + String(decoding: data, as: UTF8.self))
    fflush(stdout)
}

private final class DropControl: NSView {
    var received: String?
    var sequence: Int?

    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation {
        sender.draggingPasteboard.string(forType: .string) == fixtureText ? .copy : []
    }

    override func prepareForDragOperation(_ sender: NSDraggingInfo) -> Bool {
        sender.draggingPasteboard.string(forType: .string) == fixtureText
    }

    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        received = sender.draggingPasteboard.string(forType: .string)
        sequence = sender.draggingSequenceNumber
        return received == fixtureText
    }
}

private final class DragSource: NSView, NSDraggingSource {
    var makeItems: () -> [NSPasteboardWriting] = { [] }
    var ended: ((NSDragOperation) -> Void)?
    var began: (() -> Void)?
    var sequence: Int?
    private var mouseDownEvent: NSEvent?

    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    override func mouseDown(with event: NSEvent) {
        mouseDownEvent = event.cgEvent?.getIntegerValueField(.eventSourceUserData) == eventMarker ? event : nil
    }

    override func mouseDragged(with event: NSEvent) {
        guard let down = mouseDownEvent,
              event.cgEvent?.getIntegerValueField(.eventSourceUserData) == eventMarker else { return }
        mouseDownEvent = nil
        let objects = makeItems()
        let point = convert(down.locationInWindow, from: nil)
        let preview = NSImage(size: NSSize(width: 110, height: 24), flipped: false) { rect in
            NSColor.windowBackgroundColor.setFill()
            NSBezierPath(rect: rect).fill()
            let label = objects.count > 1 ? "Fixture files" : fixtureText
            (label as NSString).draw(at: NSPoint(x: 4, y: 4), withAttributes: [
                .font: NSFont.systemFont(ofSize: 13), .foregroundColor: NSColor.labelColor
            ])
            return true
        }
        let items = objects.enumerated().map { index, object in
            let item = NSDraggingItem(pasteboardWriter: object)
            let frame = NSRect(x: point.x - 10 + CGFloat(index) * 4, y: point.y - 12, width: 110, height: 24)
            item.setDraggingFrame(frame, contents: index == 0 ? preview : nil)
            return item
        }
        beginDraggingSession(with: items, event: down, source: self)
    }

    func draggingSession(_ session: NSDraggingSession, sourceOperationMaskFor context: NSDraggingContext) -> NSDragOperation {
        .copy
    }

    func draggingSession(_ session: NSDraggingSession, willBeginAt screenPoint: NSPoint) {
        sequence = session.draggingSequenceNumber
        record(["stage": "source-began", "taggedPointer": true, "sequence": session.draggingSequenceNumber])
        began?()
    }

    func draggingSession(_ session: NSDraggingSession, endedAt screenPoint: NSPoint, operation: NSDragOperation) {
        ended?(operation)
    }
}

private final class DragFixture {
    private let webView: WKWebView
    private let window: NSWindow
    private let source = DragSource(frame: NSRect(x: 50, y: 25, width: 60, height: 65))
    private let control = DropControl(frame: NSRect(x: 50, y: 112, width: 60, height: 65))
    private let files: [URL]

    init(_ webView: WKWebView) throws {
        self.webView = webView
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 125, height: 206),
                          styleMask: [.titled], backing: .buffered, defer: false)
        window.title = "Hub Drag Source"
        let root = URL(fileURLWithPath: FileManager.default.currentDirectoryPath, isDirectory: true)
        files = ["a file.txt", "folder", "café.txt"].map { root.appendingPathComponent($0) }
        try Data("fixture".utf8).write(to: files[0])
        try FileManager.default.createDirectory(at: files[1], withIntermediateDirectories: false)
        try Data("fixture".utf8).write(to: files[2])
        window.contentView?.addSubview(source)
        window.contentView?.addSubview(control)
        control.registerForDraggedTypes([.string])
    }

    private func fail(_ reason: String) {
        record(["stage": "blocked", "reason": reason])
        exit(1)
    }

    func start() {
        guard CGPreflightPostEventAccess(), let target = webView.window,
              let screen = NSScreen.screens.first, screen.visibleFrame.width >= 610,
              screen.visibleFrame.height >= 300 else { return fail("event posting, window or display unavailable") }
        let origin = NSPoint(x: screen.visibleFrame.midX - 265, y: screen.visibleFrame.midY - 125)
        window.setFrameOrigin(origin)
        target.setFrameOrigin(NSPoint(x: origin.x + 125, y: origin.y))
        target.orderFront(nil)
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        webView.evaluateJavaScript("editor.focus(); editor.setSelectionRange(0, 0); editor.value") { result, error in
            guard error == nil, result as? String == "LR" else { return self.fail("fixture textarea is unavailable") }
            self.recordExpectedPaths()
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { self.runCase(0) }
        }
    }

    private func recordExpectedPaths() {
        record(["stage": "ready", "expectedPaths": files.map(\.path), "expectedText": "L" + fixtureText + "R"])
    }

    private func runCase(_ index: Int) {
        let names = ["control", "text", "mixed", "escape"]
        let name = names[index]
        guard NSApp.isActive, let destination = webView.window,
              let mainScreen = NSScreen.screens.first,
              window.screen == mainScreen, destination.screen == mainScreen else {
            return fail("fixture app or main display lost")
        }
        source.makeItems = {
            let text = NSString(string: fixtureText)
            guard index == 2 else { return [text] }
            let urls: [NSPasteboardWriting] = self.files.map { $0 as NSURL }
            return urls + [text]
        }
        let began = DispatchSemaphore(value: 0)
        let ended = DispatchSemaphore(value: 0)
        source.began = { began.signal() }
        source.ended = { operation in
            ended.signal()
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) {
                if index == 0 {
                    guard operation == .copy, self.control.received == fixtureText,
                          let sequence = self.source.sequence, sequence == self.control.sequence else {
                        return self.fail("AppKit control did not receive the native drop")
                    }
                    record(["stage": name, "operation": operation.rawValue, "received": fixtureText,
                            "sequence": sequence])
                    self.runCase(index + 1)
                } else {
                    self.webView.evaluateJavaScript("({ value: editor.value, caret: editor.selectionStart, drops: trustedDrops })") {
                        value, error in
                        guard error == nil, let state = value as? [String: Any] else {
                            return self.fail("textarea observation unavailable")
                        }
                        record(["stage": name, "operation": operation.rawValue, "renderer": state])
                        if index == names.count - 1 { exit(0) }
                        self.runCase(index + 1)
                    }
                }
            }
        }

        let sourcePoint = NSPoint(x: source.bounds.midX, y: source.bounds.midY)
        let targetView: NSView = index == 0 ? control : webView
        let targetPoint = index == 0 ? NSPoint(x: control.bounds.midX, y: control.bounds.midY)
            : NSPoint(x: webView.bounds.midX, y: webView.isFlipped ? 50 : webView.bounds.maxY - 50)
        let start = screenPoint(sourcePoint, in: source, height: mainScreen.frame.height)
        let end = screenPoint(targetPoint, in: targetView, height: mainScreen.frame.height)
        let owned = Set([window.windowNumber, destination.windowNumber])
        let capture = index == 1 ? CGWindowID(exactly: destination.windowNumber) : nil
        DispatchQueue.global(qos: .userInitiated).async {
            postDrag(from: start, to: end, owned: owned, began: began, ended: ended,
                     cancel: index == 3, capture: capture)
        }
    }

    private func screenPoint(_ point: NSPoint, in view: NSView, height: CGFloat) -> CGPoint {
        let screen = view.window!.convertPoint(toScreen: view.convert(point, to: nil))
        return CGPoint(x: screen.x, y: height - screen.y)
    }
}

private func topWindow(at point: CGPoint) -> Int? {
    guard let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements],
                                                   kCGNullWindowID) as? [[String: Any]] else { return nil }
    for window in windows {
        guard window[kCGWindowLayer as String] as? Int == 0,
              let rawBounds = window[kCGWindowBounds as String] as? [String: Any],
              let bounds = CGRect(dictionaryRepresentation: rawBounds as CFDictionary),
              bounds.contains(point) else { continue }
        return window[kCGWindowNumber as String] as? Int
    }
    return nil
}

private func postDrag(from start: CGPoint, to end: CGPoint, owned: Set<Int>,
                      began: DispatchSemaphore?, ended: DispatchSemaphore, cancel: Bool, capture: CGWindowID?,
                      captureName: String = "textarea-hover.png", escapeObserved: ((Bool) -> Void)? = nil,
                      releasePosted: ((Double, Bool) -> Void)? = nil,
                      forbidden: CGPoint? = nil, observeHover: ((CGPoint, String) -> Void)? = nil) {
    guard let eventSource = CGEventSource(stateID: .combinedSessionState) else { return }
    func permits(_ point: CGPoint) -> Bool { topWindow(at: point).map(owned.contains) ?? false }
    func foreground() -> Bool { NSWorkspace.shared.frontmostApplication?.processIdentifier == getpid() }
    @discardableResult
    func post(_ type: CGEventType, _ point: CGPoint) -> Bool {
        guard let event = CGEvent(mouseEventSource: eventSource, mouseType: type,
                                  mouseCursorPosition: point, mouseButton: .left) else { return false }
        event.flags = []
        event.setIntegerValueField(.eventSourceUserData, value: eventMarker)
        event.post(tap: .cghidEventTap)
        return true
    }

    guard foreground(), permits(start), permits(end) else {
        record(["stage": "input-blocked", "reason": "source or target is obscured"])
        return
    }
    if let observeHover, post(.mouseMoved, end) {
        observeHover(end, "idle")
        guard foreground(), permits(start), permits(end) else { return }
    }
    post(.mouseMoved, start)
    Thread.sleep(forTimeInterval: 0.1)
    guard foreground(), permits(start), permits(end) else { return }
    guard post(.leftMouseDown, start) else { return }
    var last = start
    var pathPosted = false
    defer {
        let releaseAt = (Date().timeIntervalSince1970 * 1_000).rounded(.down)
        if post(.leftMouseUp, last) { releasePosted?(releaseAt, pathPosted) }
    }
    // Give WKWebView time to arm an existing text selection before moving.
    Thread.sleep(forTimeInterval: began == nil ? 0.25 : 0.10)
    let threshold = CGPoint(x: start.x, y: start.y - 12)
    guard foreground(), permits(threshold) else { return }
    guard post(.leftMouseDragged, threshold) else { return }
    last = threshold
    if let began, began.wait(timeout: .now() + 2) != .success {
        record(["stage": "input-blocked", "reason": "AppKit did not start the posted drag"])
        return
    }
    func moveDrag(to destination: CGPoint) -> Bool {
        let origin = last
        for step in 1...20 {
            Thread.sleep(forTimeInterval: 0.035)
            let progress = CGFloat(step) / 20
            let point = CGPoint(x: origin.x + (destination.x - origin.x) * progress,
                                y: origin.y + (destination.y - origin.y) * progress)
            // Crossing the gap is part of a native drag. Stop before crossing an unrelated window.
            let recipient = topWindow(at: point)
            guard foreground(), permits(destination), recipient.map(owned.contains) ?? true else {
                record(["stage": "input-blocked", "reason": "fixture lost pointer path"])
                return false
            }
            guard post(.leftMouseDragged, point) else { return false }
            last = point
        }
        return true
    }
    if let forbidden {
        guard moveDrag(to: forbidden) else { return }
        Thread.sleep(forTimeInterval: 0.45)
        if foreground(), permits(forbidden) { observeHover?(forbidden, "forbidden") }
    }
    guard moveDrag(to: end) else { return }
    pathPosted = true
    Thread.sleep(forTimeInterval: 0.45)
    if foreground(), permits(end) { observeHover?(end, "copy") }
    if let capture, foreground(), permits(end) {
        captureHover(windowID: capture, filename: captureName)
    }
    guard foreground(), permits(end), cancel else { return }
    guard ended.wait(timeout: .now()) == .timedOut,
          let escapeDown = CGEvent(keyboardEventSource: eventSource, virtualKey: 53, keyDown: true),
          let escapeUp = CGEvent(keyboardEventSource: eventSource, virtualKey: 53, keyDown: false) else {
        print("ESCAPE_BEFORE_RELEASE false")
        return
    }
    escapeDown.post(tap: .cghidEventTap)
    escapeUp.post(tap: .cghidEventTap)
    let cancelledWhileHeld = ended.wait(timeout: .now() + 0.4) == .success
    escapeObserved?(cancelledWhileHeld)
    print("ESCAPE_BEFORE_RELEASE \(cancelledWhileHeld)")
    if !cancelledWhileHeld && foreground() && permits(start) {
        // The source view rejects drops. Avoid releasing over the textarea if Escape is ignored.
        post(.leftMouseDragged, start)
        last = start
        Thread.sleep(forTimeInterval: 0.1)
    }
}

private func captureHover(windowID: CGWindowID, filename: String) {
    guard #available(macOS 14.0, *), CGPreflightScreenCaptureAccess() else {
        print("HOVER_CAPTURE unavailable")
        return
    }
    let completed = DispatchSemaphore(value: 0)
    print("HOVER_CAPTURE_WINDOW \(windowID)")
    let output = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
        .appendingPathComponent(filename)
    SCShareableContent.getExcludingDesktopWindows(true, onScreenWindowsOnly: true) { content, _ in
        guard let window = content?.windows.first(where: {
            $0.windowID == windowID && $0.owningApplication?.processID == getpid()
        }) else {
            completed.signal()
            return
        }
        let filter = SCContentFilter(desktopIndependentWindow: window)
        let configuration = SCStreamConfiguration()
        configuration.showsCursor = true
        SCScreenshotManager.captureImage(contentFilter: filter, configuration: configuration) { image, _ in
            defer { completed.signal() }
            guard let image, let file = CGImageDestinationCreateWithURL(output as CFURL, "public.png" as CFString, 1, nil) else { return }
            CGImageDestinationAddImage(file, image, nil)
            if CGImageDestinationFinalize(file) { print("HOVER_CAPTURE written") }
        }
    }
    let withinHold = completed.wait(timeout: .now() + 1) == .success
    print("HOVER_CAPTURE_REQUEST_SETTLED_BEFORE_RELEASE \(withinHold)")
}

@_cdecl("run_hub_drag_fixture")
public func runHubDragFixture(_ pointer: UnsafeMutableRawPointer) {
    let view = Unmanaged<WKWebView>.fromOpaque(pointer).takeUnretainedValue()
    do {
        fixture = try DragFixture(view)
        fixture?.start()
    } catch {
        record(["stage": "blocked", "reason": String(describing: error)])
        exit(1)
    }
}
