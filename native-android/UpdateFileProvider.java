package com.veloplayer.app;

import androidx.core.content.FileProvider;

/**
 * Dedicated FileProvider subclass so OTA APK updates never collide
 * with Capacitor's built-in FileProvider authority.
 */
public class UpdateFileProvider extends FileProvider {
}
