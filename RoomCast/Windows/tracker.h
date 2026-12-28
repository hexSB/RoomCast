// MediaPipe's face and hand landmarkers, run natively by one background thread.
#pragma once
#include <cstdint>
#include <string>

// Folder has libmediapipe.dll and the .task files. Reopening starts a new session.
bool trackerOpen(const std::wstring &folder,std::string &error);
// Returns the whole {type:"track-result",...} or {type:"track-error",message} message.
std::string trackerRun(const uint8_t *rgba,int width,int height,int64_t ms,bool hands);
void trackerClose();
