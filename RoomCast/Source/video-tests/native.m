// The production reader and decoder with the system camera replaced by a picture on disk.
#define ROOMCAST_CAMERA_TEST
#import <CoreVideo/CoreVideo.h>
#import "../camera.m"
#import <CoreImage/CoreImage.h>
void deliver(CVPixelBufferRef image) {
    static int count;
    if (++count==30) {
        CIImage *picture=[CIImage imageWithCVPixelBuffer:image];
        [[CIContext context] writePNGRepresentationOfImage:picture toURL:[NSURL fileURLWithPath:@(getenv("ROOMCAST_CAMERA_PICTURE"))]
            format:kCIFormatRGBA8 colorSpace:CGColorSpaceCreateWithName(kCGColorSpaceSRGB) options:@{} error:nil];
    }
    FILE *f=fopen(getenv("ROOMCAST_CAMERA_COUNT"),"w");
    if (f) { fprintf(f,"%zux%zu %d",CVPixelBufferGetWidth(image),CVPixelBufferGetHeight(image),count); fclose(f); }
}
int main(void) {
    const char *state=getenv("ROOMCAST_CAMERA_STATE");
    char line[16]={0};
    FILE *f=fopen(state,"r");
    if (f) { fscanf(f,"%15s",line); fclose(f); }
    return strcmp(line,"live") ? say(line,3) : cameraMain();
}
