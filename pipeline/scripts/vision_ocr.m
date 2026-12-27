#import <Foundation/Foundation.h>
#import <Vision/Vision.h>
#import <AppKit/AppKit.h>

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        if (argc < 2) {
            fprintf(stderr, "Usage: vision_ocr <manifest.json>\n");
            return 1;
        }
        NSString *manifestPath = [NSString stringWithUTF8String:argv[1]];
        NSData *data = [NSData dataWithContentsOfFile:manifestPath];
        if (!data) {
            fprintf(stderr, "Failed to read manifest: %s\n", argv[1]);
            return 1;
        }
        NSError *err = nil;
        NSArray *items = [NSJSONSerialization JSONObjectWithData:data options:0 error:&err];
        if (!items || err) {
            fprintf(stderr, "Invalid JSON manifest\n");
            return 1;
        }

        NSMutableArray *results = [NSMutableArray arrayWithCapacity:items.count];
        for (NSDictionary *item in items) {
            NSNumber *seq = item[@"seq"];
            NSString *path = item[@"path"];
            NSMutableArray *cands = [NSMutableArray array];

            NSImage *nsImg = [[NSImage alloc] initWithContentsOfFile:path];
            CGImageRef cgImg = [nsImg CGImageForProposedRect:NULL context:nil hints:nil];
            if (cgImg) {
                VNRecognizeTextRequest *req = [[VNRecognizeTextRequest alloc] init];
                req.recognitionLevel = VNRequestTextRecognitionLevelAccurate;
                req.recognitionLanguages = @[@"zh-Hant", @"zh-Hans"];
                req.usesLanguageCorrection = NO;

                VNImageRequestHandler *handler = [[VNImageRequestHandler alloc] initWithCGImage:cgImg options:@{}];
                NSError *ocrErr = nil;
                if ([handler performRequests:@[req] error:&ocrErr]) {
                    for (VNRecognizedTextObservation *obs in req.results) {
                        for (VNRecognizedText *cand in [obs topCandidates:5]) {
                            NSString *s = [cand.string stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
                            if (s.length > 0) {
                                [cands addObject:s];
                            }
                        }
                    }
                } else if (ocrErr) {
                    fprintf(stderr, "OCR error seq %d: %s\n", seq.intValue, ocrErr.localizedDescription.UTF8String);
                }
            }
            [results addObject:@{@"seq": seq, @"candidates": cands}];
        }

        NSData *outData = [NSJSONSerialization dataWithJSONObject:results options:0 error:nil];
        NSString *outStr = [[NSString alloc] initWithData:outData encoding:NSUTF8StringEncoding];
        printf("%s\n", outStr.UTF8String);
    }
    return 0;
}
