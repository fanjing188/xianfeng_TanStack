#include <stdint.h>
#include <stdlib.h>
#include "webp/decode.h"

static int width;
static int height;
static int channels;

void* input_buffer(size_t size) {
  if (size == 0 || size > 10 * 1024 * 1024) return NULL;
  return malloc(size);
}

uint8_t* decode_review(const uint8_t* data, size_t size) {
  WebPBitstreamFeatures features;
  if (size == 0 || size > 10 * 1024 * 1024 ||
      WebPGetFeatures(data, size, &features) != VP8_STATUS_OK ||
      features.has_animation || features.width <= 0 || features.height <= 0 ||
      features.width > 8192 || features.height > 8192) return NULL;
  const int padded_width = features.width < 280 ? 280 : features.width;
  const int padded_height = features.height < 280 ? 280 : features.height;
  if (padded_width * padded_height > 32000000) return NULL;

  uint8_t* pixels = features.has_alpha
    ? WebPDecodeRGBA(data, size, &width, &height)
    : WebPDecodeRGB(data, size, &width, &height);
  channels = features.has_alpha ? 4 : 3;
  return pixels;
}

int review_width(void) { return width; }
int review_height(void) { return height; }
int review_channels(void) { return channels; }
