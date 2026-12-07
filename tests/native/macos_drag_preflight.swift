import AppKit
import ApplicationServices
import CoreGraphics
import SystemConfiguration

func checkFileURLs(_ objects: [NSPasteboardWriting], expected: [String]) throws -> [String] {
    let pasteboard = NSPasteboard.withUniqueName()
    defer { pasteboard.releaseGlobally() }
    guard pasteboard.writeObjects(objects) else {
        throw NSError(domain: "DragPasteboardWrite", code: 1)
    }
    let urls = pasteboard.readObjects(forClasses: [NSURL.self],
        options: [.urlReadingFileURLsOnly: true]) as? [NSURL] ?? []
    let paths = urls.compactMap { $0.filePathURL?.path }
    guard paths == expected else {
        throw NSError(domain: "DragPasteboardPaths", code: 1, userInfo: [
            "expected": expected, "actual": paths
        ])
    }
    return paths
}

var consoleUID: uid_t = 0
let hasConsoleUser = SCDynamicStoreCopyConsoleUser(nil, &consoleUID, nil) != nil
let display = CGMainDisplayID()
let evidence: [String: Any] = [
    "processMatchesConsoleUser": hasConsoleUser && consoleUID == getuid(),
    "foregroundApplicationPresent": NSWorkspace.shared.frontmostApplication != nil,
    "activeMainDisplay": display != kCGNullDirectDisplay && CGDisplayIsActive(display) != 0,
    "accessibilityTrusted": AXIsProcessTrusted(),
    "eventPostingPreflight": CGPreflightPostEventAccess(),
    "eventListeningPreflight": CGPreflightListenEventAccess(),
    "screenCapturePreflight": CGPreflightScreenCaptureAccess(),
    "nativeInput": "unverified; no event was posted",
    "nativeDrop": "unverified; no drag session was started",
    "screenCapture": "unverified; no screen was captured"
]
let json = try JSONSerialization.data(withJSONObject: evidence, options: [.prettyPrinted, .sortedKeys])
print(String(decoding: json, as: UTF8.self))

// NSDraggingInfo and pointer input are outside this named pasteboard fixture.
let fm = FileManager.default
let root = fm.temporaryDirectory.appendingPathComponent("hub-drag-" + UUID().uuidString, isDirectory: true)
try fm.createDirectory(at: root, withIntermediateDirectories: false)
defer { try? fm.removeItem(at: root) }
let first = root.appendingPathComponent("a file.txt", isDirectory: false)
let folder = root.appendingPathComponent("folder", isDirectory: true)
let second = root.appendingPathComponent("café.txt", isDirectory: false)
try "first".write(to: first, atomically: true, encoding: .utf8)
try fm.createDirectory(at: folder, withIntermediateDirectories: false)
try "second".write(to: second, atomically: true, encoding: .utf8)

let plainText = NSString(string: first.absoluteString)
let webURL = NSURL(string: "https://example.invalid/file")!
let textPaths = try checkFileURLs([plainText], expected: [])
let webPaths = try checkFileURLs([webURL], expected: [])
let expected = [first.path, folder.path, second.path]
let mixedPaths = try checkFileURLs([first as NSURL, folder as NSURL, second as NSURL, plainText], expected: expected)
let paths = try JSONSerialization.data(withJSONObject: [
    "namedPasteboardOnly": true, "textPaths": textPaths, "webPaths": webPaths,
    "expectedMixedPaths": expected, "mixedPaths": mixedPaths
], options: [.prettyPrinted, .sortedKeys])
print(String(decoding: paths, as: UTF8.self))
