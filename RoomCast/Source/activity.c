// Poll aggregate activity only while the studio's opt-in connection is open.
// No event taps, key identities, window titles or text.
#include <CoreGraphics/CoreGraphics.h>
#include <math.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>

static const CGEventSourceStateID session = kCGEventSourceStateCombinedSessionState;
static double fraction(double v) { return fmin(1, fmax(0, v)); }
static double pulse(double seconds) { return fraction(1 - seconds / .175); }

static CGRect desktop(void) {
    CGDirectDisplayID display[32];
    uint32_t count = 0;
    CGRect bounds = CGRectNull;
    if (CGGetActiveDisplayList(32, display, &count) == kCGErrorSuccess) {
        for (uint32_t i=0; i<count; i++) bounds = CGRectUnion(bounds, CGDisplayBounds(display[i]));
    }
    return CGRectIsEmpty(bounds) ? CGDisplayBounds(CGMainDisplayID()) : bounds;
}

static void sample(char line[192], CGRect bounds, CGPoint p, bool left, bool right, double wheelAge, double keyAge) {
    double x = fraction((p.x - bounds.origin.x) / bounds.size.width);
    double y = fraction((p.y - bounds.origin.y) / bounds.size.height);
    snprintf(line, 192, "{\"x\":%.4f,\"y\":%.4f,\"left\":%s,\"right\":%s,\"scroll\":%.2f,\"typing\":%.2f}",
        x, y, left ? "true" : "false", right ? "true" : "false", pulse(wheelAge), pulse(keyAge));
}

int deskActivity(void) {
    char line[192], previous[192] = {0};
    CGRect bounds = CGRectNull;
    for (unsigned n = 0; ; ++n) {
        if (n % 60 == 0) bounds = desktop();
        CGEventRef cursor = CGEventCreate(NULL);
        if (!cursor || CGRectIsEmpty(bounds)) return 1;
        CGPoint p = CGEventGetLocation(cursor);
        CFRelease(cursor);
        // Hold short taps long enough to animate at 24, 30 or 60 fps.
        bool left = CGEventSourceButtonState(session, kCGMouseButtonLeft) ||
            CGEventSourceSecondsSinceLastEventType(session, kCGEventLeftMouseDown) < .07;
        bool right = CGEventSourceButtonState(session, kCGMouseButtonRight) ||
            CGEventSourceSecondsSinceLastEventType(session, kCGEventRightMouseDown) < .07;
        sample(line, bounds, p, left, right,
            CGEventSourceSecondsSinceLastEventType(session, kCGEventScrollWheel),
            CGEventSourceSecondsSinceLastEventType(session, kCGEventKeyDown));
        if (n % 30 == 0 || strcmp(previous,line)) {
            if (puts(line) < 0 || fflush(stdout)) return 1;
            strcpy(previous, line);
        }
        usleep(16667);
    }
}
