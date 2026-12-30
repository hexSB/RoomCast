#import <Cocoa/Cocoa.h>
#include <unistd.h>
int deskActivity(void);
int monitorMain(int argc, const char **argv);
int cameraMain(void);
int trackMain(void);
int main(int argc, const char **argv) {
  if (argc==2 && !strcmp(argv[1],"--desk-activity")) return deskActivity();
  if (argc==2 && !strcmp(argv[1],"--camera")) return cameraMain();
  if (argc==2 && !strcmp(argv[1],"--track")) return trackMain();
  @autoreleasepool {
    if (argc>=2 && (!strcmp(argv[1],"--monitor-list") || !strcmp(argv[1],"--monitor-stream") || !strcmp(argv[1],"--studio-display")))
      return monitorMain(argc,argv);
    NSBundle *bundle=NSBundle.mainBundle;
    NSString *path=[bundle pathForResource:@"server" ofType:@"cjs"];
    NSString *bin=@"/opt/homebrew/bin/node";
    if (![NSFileManager.defaultManager isExecutableFileAtPath:bin]) bin=@"/usr/local/bin/node";
    BOOL serve=argc>1 && strcmp(argv[1],"--serve")==0;
    BOOL room=argc==2 && strcmp(argv[1],"--equibop")==0;
    if (room) {
      if (!path) return 1;
      execl(bin.fileSystemRepresentation,"node",path.fileSystemRepresentation,"--equibop",NULL);
      return 1;
    }
    if (path && [NSFileManager.defaultManager isExecutableFileAtPath:@"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]) {
      execl(bin.fileSystemRepresentation,"node",path.fileSystemRepresentation,serve?"--serve":NULL,NULL);
    }
    [NSApplication sharedApplication];
    NSAlert *note=[NSAlert new];
    note.messageText=@"RoomCast could not start.";
    note.informativeText=@"Check that Chrome is in Applications and Homebrew Node.js is installed. Keep the app bundle intact.";
    [note runModal];
    return 1;
  }
}
