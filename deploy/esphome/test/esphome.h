#pragma once
#include <cstdio>
#include <functional>
#include <ctime>
#include <cstdlib>
#define ESP_LOGI(tag, ...) (printf("[I] " __VA_ARGS__), printf("\n"))
#define ESP_LOGW(tag, ...) (printf("[W] " __VA_ARGS__), printf("\n"))
