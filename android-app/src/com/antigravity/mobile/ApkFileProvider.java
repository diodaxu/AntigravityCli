package com.antigravity.mobile;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;

/**
 * Zero-dependency ContentProvider exposing only cacheDir/update.apk for Android 7+ system package installer.
 */
public class ApkFileProvider extends ContentProvider {
    public static final String AUTHORITY = "com.antigravity.mobile.apkprovider";
    public static final String APK_FILENAME = "update.apk";
    public static final Uri CONTENT_URI = Uri.parse("content://" + AUTHORITY + "/" + APK_FILENAME);

    @Override
    public boolean onCreate() {
        return true;
    }

    private File getApkFile() {
        Context ctx = getContext();
        if (ctx == null) return null;
        return new File(ctx.getCacheDir(), APK_FILENAME);
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
        File apk = getApkFile();
        if (apk == null || !apk.exists()) return null;

        String[] cols = (projection != null && projection.length > 0)
                ? projection
                : new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};

        MatrixCursor cursor = new MatrixCursor(cols, 1);
        Object[] row = new Object[cols.length];
        for (int i = 0; i < cols.length; i++) {
            if (OpenableColumns.DISPLAY_NAME.equals(cols[i])) {
                row[i] = "AntigravityMobile.apk";
            } else if (OpenableColumns.SIZE.equals(cols[i])) {
                row[i] = apk.length();
            } else {
                row[i] = null;
            }
        }
        cursor.addRow(row);
        return cursor;
    }

    @Override
    public String getType(Uri uri) {
        return "application/vnd.android.package-archive";
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        if (mode != null && (mode.contains("w") || mode.contains("t"))) {
            throw new SecurityException("Read-only provider");
        }
        File apk = getApkFile();
        if (apk == null || !apk.exists() || !apk.isFile()) {
            throw new FileNotFoundException("Update APK not found");
        }
        return ParcelFileDescriptor.open(apk, ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        throw new UnsupportedOperationException("Read-only provider");
    }

    @Override
    public int delete(Uri uri, String selection, String[] selectionArgs) {
        throw new UnsupportedOperationException("Read-only provider");
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) {
        throw new UnsupportedOperationException("Read-only provider");
    }
}
