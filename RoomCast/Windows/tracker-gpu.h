// MediaPipe's face and hand landmarkers with the models on the graphics card.
#pragma once
#include <cstdint>
#include <string>

// Results as laid out in MediaPipe 0.10.32's C API, which both trackers fill.
struct Point { float x,y,z; bool hasVisibility; float visibility; bool hasPresence; float presence; const char *name; };
struct Points { const Point *at; uint32_t count; };
struct Category { int index; float score; const char *name,*display; };
struct Categories { const Category *at; uint32_t count; };
struct Matrix { uint32_t rows,cols; const float *at; };
struct FaceResult { const Points *faces; uint32_t count; const Categories *shapes; uint32_t shapeCount; const Matrix *matrixes; uint32_t matrixCount; };
struct HandResult { const Categories *sides; uint32_t sideCount; const Points *hands; uint32_t count; const Points *worlds; uint32_t worldCount; };

// False means this PC has no usable graphics card or it stopped working. Close and use the processor.
bool gpuOpen(const std::wstring &folder);
// The results stay valid until the next call. Hands go on for 2 seconds after the face is gone.
bool gpuTrack(const uint8_t *rgba,int width,int height,int64_t ms,bool hands,FaceResult &f,HandResult &h);
void gpuClose();
