import AppKit
import AVFoundation
import ImageIO
import Photos
import UniformTypeIdentifiers

let a = CommandLine.arguments, id = UUID().uuidString
guard a.count == 5 else { print("usage: livephoto <still.png> <video.mp4> <out.HEIC> <out.MOV>"); exit(2) }
let still = URL(fileURLWithPath: a[1]), movie = URL(fileURLWithPath: a[2]), jpg = URL(fileURLWithPath: a[3]), mov = URL(fileURLWithPath: a[4])
for u in [jpg, mov] { try? FileManager.default.removeItem(at: u) }
guard let src = CGImageSourceCreateWithURL(still as CFURL, nil) else { print("cannot read \(a[1])"); exit(1) }
let dst = CGImageDestinationCreateWithURL(jpg as CFURL, UTType.heic.identifier as CFString, 1, nil)!
CGImageDestinationAddImageFromSource(dst, src, 0, [kCGImagePropertyMakerAppleDictionary: ["17": id], kCGImageDestinationLossyCompressionQuality: 0.97] as CFDictionary)
guard CGImageDestinationFinalize(dst) else { fatalError("the photo could not be written") }

func item(_ key: String, _ space: AVMetadataKeySpace, _ value: NSObject & NSCopying, _ type: String) -> AVMutableMetadataItem {
    let m = AVMutableMetadataItem(); m.key = key as NSString; m.keySpace = space; m.value = value; m.dataType = type; return m
}
let done = DispatchSemaphore(value: 0)
_ = Task {
    let asset = AVURLAsset(url: movie), track = try await asset.loadTracks(withMediaType: .video)[0]
    let length = try await asset.load(.duration), format = try await track.load(.formatDescriptions)[0]
    let reader = try AVAssetReader(asset: asset), output = AVAssetReaderTrackOutput(track: track, outputSettings: nil)
    reader.add(output)
    let writer = try AVAssetWriter(outputURL: mov, fileType: .mov)
    writer.metadata = [item("com.apple.quicktime.content.identifier", .quickTimeMetadata, id as NSString, "com.apple.metadata.datatype.UTF-8")]
    let video = AVAssetWriterInput(mediaType: .video, outputSettings: nil, sourceFormatHint: format)
    let spec = [[kCMMetadataFormatDescriptionMetadataSpecificationKey_Identifier: "mdta/com.apple.quicktime.still-image-time", kCMMetadataFormatDescriptionMetadataSpecificationKey_DataType: "com.apple.metadata.datatype.int8"]] as CFArray
    var desc: CMFormatDescription?
    CMMetadataFormatDescriptionCreateWithMetadataSpecifications(allocator: nil, metadataType: kCMMetadataFormatType_Boxed, metadataSpecifications: spec, formatDescriptionOut: &desc)
    let meta = AVAssetWriterInput(mediaType: .metadata, outputSettings: nil, sourceFormatHint: desc), adaptor = AVAssetWriterInputMetadataAdaptor(assetWriterInput: meta)
    writer.add(video); writer.add(meta)
    reader.startReading(); writer.startWriting(); writer.startSession(atSourceTime: .zero)
    let at = CMTimeSubtract(length, CMTime(value: 1, timescale: 30))
    adaptor.append(AVTimedMetadataGroup(items: [item("com.apple.quicktime.still-image-time", .quickTimeMetadata, 0 as NSNumber, "com.apple.metadata.datatype.int8")], timeRange: CMTimeRange(start: at, duration: CMTime(value: 1, timescale: 30))))
    meta.markAsFinished()
    while let s = output.copyNextSampleBuffer() { while !video.isReadyForMoreMediaData { try await Task.sleep(nanoseconds: 2_000_000) }; video.append(s) }
    video.markAsFinished(); await writer.finishWriting()
    print("video", writer.status == .completed ? "ok" : "\(String(describing: writer.error))", CMTimeGetSeconds(length))
    done.signal()
}
done.wait()
var ok = false
PHLivePhoto.request(withResourceFileURLs: [jpg, mov], placeholderImage: nil, targetSize: .zero, contentMode: .aspectFit) { p, info in
    if let e = info[PHLivePhotoInfoErrorKey] { print("error", e) }
    if let p = p, (info[PHLivePhotoInfoIsDegradedKey] as? Bool) != true { ok = true; print("valid Live Photo", p.size) }
}
let end = Date().addingTimeInterval(15)
while !ok && Date() < end { RunLoop.main.run(until: Date().addingTimeInterval(0.2)) }
if !ok { print("the result is not a valid Live Photo"); exit(1) }
