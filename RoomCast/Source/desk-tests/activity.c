// Format synthetic two-monitor data with the same function as the Mac helper.
// Nothing in this test executable asks the window server for user activity.
#include "../activity.c"
#include <assert.h>

int main(int argc, char **argv) {
    assert(argc==2 && !strcmp(argv[1],"--desk-activity"));
    CGRect bounds=CGRectUnion(CGRectMake(-1920,-240,1920,1080),CGRectMake(0,0,1600,1200));
    char line[192];
    double x,y,scroll,key;
    int left,right;
    while (scanf("%lf %lf %d %d %lf %lf",&x,&y,&left,&right,&scroll,&key)==6) {
        sample(line,bounds,CGPointMake(x,y),left,right,scroll,key);
        puts(line);
        fflush(stdout);
    }
    return 0;
}
