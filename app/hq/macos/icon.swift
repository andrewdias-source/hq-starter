// Draws the app icon: the first letter of the app's name in white on a black rounded square (macOS grid).
// swift macos/icon.swift "<App name>" out.png   (1024 x 1024, no other tools needed)
import AppKit

let name = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "HQ"
let out = CommandLine.arguments.count > 2 ? CommandLine.arguments[2] : "icon.png"
let letter = String(name.trimmingCharacters(in: .whitespaces).first ?? "H").uppercased()
let S: CGFloat = 1024
let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(S), pixelsHigh: Int(S), bitsPerSample: 8, samplesPerPixel: 4,
                           hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
NSColor.clear.set(); NSRect(x: 0, y: 0, width: S, height: S).fill()
let tile = NSRect(x: 100, y: 100, width: 824, height: 824)
NSColor(calibratedWhite: 0.04, alpha: 1).setFill()
NSBezierPath(roundedRect: tile, xRadius: 185, yRadius: 185).fill()
let font = NSFont.systemFont(ofSize: 560, weight: .bold)
let attrs: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: NSColor.white]
let str = NSAttributedString(string: letter, attributes: attrs)
let b = str.boundingRect(with: NSSize(width: S, height: S), options: [.usesLineFragmentOrigin])
let capH = font.capHeight
str.draw(at: NSPoint(x: tile.midX - b.width / 2, y: tile.midY - capH / 2 + font.descender * 0 - (b.height - font.ascender + font.descender) / 2 + font.descender * -1 - capH * 0.02 - (font.ascender - capH) / 2 + (font.ascender - capH) / 2 - font.descender))
NSGraphicsContext.restoreGraphicsState()
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: out))
