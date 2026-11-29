package com.antigravity.mobile;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.ImageFormat;
import android.graphics.LinearGradient;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.SurfaceTexture;
import android.hardware.camera2.CameraCaptureSession;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraDevice;
import android.hardware.camera2.CameraManager;
import android.hardware.camera2.CaptureRequest;
import android.hardware.camera2.params.StreamConfigurationMap;
import android.media.Image;
import android.media.ImageReader;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.util.Size;
import android.view.Gravity;
import android.view.Surface;
import android.view.TextureView;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import com.google.zxing.BarcodeFormat;
import com.google.zxing.BinaryBitmap;
import com.google.zxing.DecodeHintType;
import com.google.zxing.LuminanceSource;
import com.google.zxing.MultiFormatReader;
import com.google.zxing.NotFoundException;
import com.google.zxing.PlanarYUVLuminanceSource;
import com.google.zxing.RGBLuminanceSource;
import com.google.zxing.Result;
import com.google.zxing.common.GlobalHistogramBinarizer;
import com.google.zxing.common.HybridBinarizer;

import java.io.InputStream;
import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.EnumMap;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Crash-Hardened Native Android Camera2 + Official ZXing Core QR Scanner Activity.
 * - Synchronized Camera2 open/close lifecycle (immune to permission-dialog onPause/onResume races)
 * - Zero PorterDuff.CLEAR / LAYER_TYPE_HARDWARE GPU hazards on Xiaomi/HyperOS/Adreno
 * - OOM-safe preview size clamping (never falls back to 50MP sensor sizes) + reusable YUV buffer
 * - Continuous autofocus, flashlight toggle, gallery QR image decoding (ARGB_8888 safe)
 */
public class QrScanActivity extends Activity {
    public static final String EXTRA_QR_RESULT = "qr_result";
    public static final String EXTRA_SCAN_PURPOSE = "scan_purpose";
    private static final int REQ_CAMERA_PERM = 201;
    private static final int REQ_GALLERY_IMG = 202;

    private TextureView textureView;
    private ScanOverlayView overlayView;
    private Button btnTorch;
    private TextView txtHint;

    private final Object cameraLock = new Object();
    private HandlerThread bgThread;
    private Handler bgHandler;
    private CameraDevice cameraDevice;
    private CameraCaptureSession captureSession;
    private CaptureRequest.Builder previewBuilder;
    private ImageReader imageReader;
    private Surface previewSurface;
    private String cameraId;
    private Size previewSize = new Size(1280, 720);
    private boolean flashAvailable = false;
    private boolean continuousAfSupported = false;
    private boolean torchOn = false;
    private boolean activityResumed = false;
    private boolean retriedSafe640 = false;

    private final AtomicBoolean cameraOpening = new AtomicBoolean(false);
    private final AtomicBoolean resultDelivered = new AtomicBoolean(false);
    private final AtomicBoolean decodingFrame = new AtomicBoolean(false);
    private long lastDecodeAtMs = 0L;
    private MultiFormatReader qrReader;
    private byte[] yDataBuf = null;
    private byte[] rowScratchBuf = null;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        try {
            Window w = getWindow();
            if (w != null) {
                w.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
                w.setStatusBarColor(Color.parseColor("#090c12"));
                w.setNavigationBarColor(Color.parseColor("#090c12"));
            }

            qrReader = buildQrReader();
            buildUi();

            if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(new String[]{Manifest.permission.CAMERA}, REQ_CAMERA_PERM);
            }
        } catch (Throwable t) {
            Toast.makeText(this, "扫码页面初始化失败：" + t.getMessage(), Toast.LENGTH_LONG).show();
            finish();
        }
    }

    private MultiFormatReader buildQrReader() {
        MultiFormatReader reader = new MultiFormatReader();
        Map<DecodeHintType, Object> hints = new EnumMap<>(DecodeHintType.class);
        hints.put(DecodeHintType.POSSIBLE_FORMATS, Collections.singletonList(BarcodeFormat.QR_CODE));
        hints.put(DecodeHintType.TRY_HARDER, Boolean.TRUE);
        hints.put(DecodeHintType.ALSO_INVERTED, Boolean.TRUE);
        hints.put(DecodeHintType.CHARACTER_SET, "UTF-8");
        reader.setHints(hints);
        return reader;
    }

    private void buildUi() {
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        root.setFitsSystemWindows(true);

        textureView = new TextureView(this);
        textureView.setSurfaceTextureListener(surfaceListener);
        root.addView(textureView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
        ));

        overlayView = new ScanOverlayView(this);
        root.addView(overlayView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
        ));

        float dp = getResources().getDisplayMetrics().density;

        // Top Bar
        LinearLayout topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setPadding((int) (12 * dp), (int) (12 * dp), (int) (12 * dp), (int) (12 * dp));
        topBar.setBackgroundColor(Color.parseColor("#88090c12"));

        Button btnBack = makePillButton("← 返回", dp);
        btnBack.setOnClickListener(v -> finish());
        topBar.addView(btnBack);

        TextView title = new TextView(this);
        title.setText("扫描电脑配对二维码");
        title.setTextColor(Color.WHITE);
        title.setTextSize(16f);
        title.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams titleLp = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        topBar.addView(title, titleLp);

        Button btnSpacer = makePillButton("相册", dp);
        btnSpacer.setOnClickListener(v -> openGalleryPicker());
        topBar.addView(btnSpacer);

        FrameLayout.LayoutParams topLp = new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.TOP
        );
        root.addView(topBar, topLp);

        // Bottom Controls
        LinearLayout bottomWrap = new LinearLayout(this);
        bottomWrap.setOrientation(LinearLayout.VERTICAL);
        bottomWrap.setGravity(Gravity.CENTER_HORIZONTAL);
        bottomWrap.setPadding((int) (20 * dp), (int) (14 * dp), (int) (20 * dp), (int) (28 * dp));
        bottomWrap.setBackgroundColor(Color.parseColor("#99090c12"));

        txtHint = new TextView(this);
        txtHint.setText("对准电脑端「手机遥控」二维码，也支持相册选图识别");
        txtHint.setTextColor(Color.parseColor("#cbd5e1"));
        txtHint.setTextSize(13f);
        txtHint.setGravity(Gravity.CENTER);
        bottomWrap.addView(txtHint);

        LinearLayout btnRow = new LinearLayout(this);
        btnRow.setOrientation(LinearLayout.HORIZONTAL);
        btnRow.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams rowLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        rowLp.topMargin = (int) (14 * dp);

        btnTorch = makePillButton("🔦 开启照明", dp);
        btnTorch.setOnClickListener(v -> toggleTorch());
        LinearLayout.LayoutParams b1Lp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        b1Lp.rightMargin = (int) (14 * dp);
        btnRow.addView(btnTorch, b1Lp);

        Button btnGallery = makePillButton("🖼️ 从相册选图", dp);
        btnGallery.setOnClickListener(v -> openGalleryPicker());
        btnRow.addView(btnGallery);

        bottomWrap.addView(btnRow, rowLp);

        FrameLayout.LayoutParams botLp = new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.BOTTOM
        );
        root.addView(bottomWrap, botLp);

        setContentView(root);
    }

    private Button makePillButton(String text, float dp) {
        Button b = new Button(this);
        b.setText(text);
        b.setAllCaps(false);
        b.setTextColor(Color.WHITE);
        b.setTextSize(13f);
        b.setPadding((int) (14 * dp), (int) (7 * dp), (int) (14 * dp), (int) (7 * dp));
        b.setMinHeight(0);
        b.setMinimumHeight((int) (36 * dp));
        b.setMinWidth(0);
        b.setMinimumWidth(0);
        android.graphics.drawable.GradientDrawable bg = new android.graphics.drawable.GradientDrawable();
        bg.setColor(Color.parseColor("#cc1e293b"));
        bg.setCornerRadius(999f);
        bg.setStroke((int) Math.max(1, dp), Color.parseColor("#55818cf8"));
        b.setBackground(bg);
        return b;
    }

    @Override
    protected void onResume() {
        super.onResume();
        activityResumed = true;
        startBgThread();
        if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            if (textureView != null && textureView.isAvailable()) {
                openCamera(textureView.getWidth(), textureView.getHeight());
            } else if (textureView != null) {
                textureView.setSurfaceTextureListener(surfaceListener);
            }
        }
    }

    @Override
    protected void onPause() {
        activityResumed = false;
        closeCamera();
        stopBgThread();
        super.onPause();
    }

    private final TextureView.SurfaceTextureListener surfaceListener = new TextureView.SurfaceTextureListener() {
        @Override
        public void onSurfaceTextureAvailable(SurfaceTexture surface, int width, int height) {
            if (activityResumed && checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                openCamera(width, height);
            }
        }

        @Override
        public void onSurfaceTextureSizeChanged(SurfaceTexture surface, int width, int height) {
            configureTransform(width, height);
        }

        @Override
        public boolean onSurfaceTextureDestroyed(SurfaceTexture surface) {
            closeCamera();
            return true;
        }

        @Override
        public void onSurfaceTextureUpdated(SurfaceTexture surface) {}
    };

    private synchronized void startBgThread() {
        if (bgThread != null && bgThread.isAlive()) return;
        bgThread = new HandlerThread("ag-qr-cam");
        bgThread.start();
        bgHandler = new Handler(bgThread.getLooper());
    }

    private synchronized void stopBgThread() {
        if (bgThread == null) return;
        try {
            bgThread.quitSafely();
            bgThread.join(600);
        } catch (Throwable ignored) {}
        bgThread = null;
        bgHandler = null;
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_CAMERA_PERM) {
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                // onResume() will fire right after permission dialog closes; only open here if already resumed
                if (activityResumed && textureView != null && textureView.isAvailable()) {
                    startBgThread();
                    openCamera(textureView.getWidth(), textureView.getHeight());
                }
            } else {
                if (txtHint != null) txtHint.setText("未获得相机权限，您仍可点击下方「从相册选图」识别二维码截图");
                Toast.makeText(this, "未授予相机权限，可使用相册选图扫码", Toast.LENGTH_LONG).show();
            }
        }
    }

    private void openCamera(int viewWidth, int viewHeight) {
        if (!activityResumed || resultDelivered.get() || isFinishing()) return;
        if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) return;
        if (!cameraOpening.compareAndSet(false, true)) return;

        startBgThread();
        final Handler h = bgHandler;
        if (h == null) {
            cameraOpening.set(false);
            return;
        }

        synchronized (cameraLock) {
            if (cameraDevice != null) {
                cameraOpening.set(false);
                return;
            }
        }

        try {
            CameraManager cm = (CameraManager) getSystemService(Context.CAMERA_SERVICE);
            if (cm == null) {
                cameraOpening.set(false);
                return;
            }
            String pickedId = null;
            String[] idList = cm.getCameraIdList();
            for (String id : idList) {
                CameraCharacteristics cc = cm.getCameraCharacteristics(id);
                Integer facing = cc.get(CameraCharacteristics.LENS_FACING);
                if (facing != null && facing == CameraCharacteristics.LENS_FACING_BACK) {
                    pickedId = id;
                    break;
                }
            }
            if (pickedId == null && idList.length > 0) {
                pickedId = idList[0];
            }
            if (pickedId == null) {
                cameraOpening.set(false);
                runOnUiThread(() -> {
                    if (txtHint != null) txtHint.setText("未检测到可用摄像头，请使用「从相册选图」");
                });
                return;
            }
            cameraId = pickedId;
            CameraCharacteristics cc = cm.getCameraCharacteristics(cameraId);
            Boolean hasFlash = cc.get(CameraCharacteristics.FLASH_INFO_AVAILABLE);
            flashAvailable = Boolean.TRUE.equals(hasFlash);
            runOnUiThread(() -> {
                if (btnTorch != null) btnTorch.setVisibility(flashAvailable ? View.VISIBLE : View.GONE);
            });

            int[] afModes = cc.get(CameraCharacteristics.CONTROL_AF_AVAILABLE_MODES);
            continuousAfSupported = false;
            if (afModes != null) {
                for (int mode : afModes) {
                    if (mode == CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE) {
                        continuousAfSupported = true;
                        break;
                    }
                }
            }

            StreamConfigurationMap map = cc.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP);
            if (map != null) {
                Size[] yuvSizes = map.getOutputSizes(ImageFormat.YUV_420_888);
                Size[] texSizes = map.getOutputSizes(SurfaceTexture.class);
                Size[] commonSizes = intersectSizes(yuvSizes, texSizes);
                previewSize = retriedSafe640
                        ? pickOptimalSize(commonSizes.length > 0 ? commonSizes : yuvSizes, 640, 480)
                        : pickOptimalSize(commonSizes.length > 0 ? commonSizes : yuvSizes, 1280, 720);
            }
            runOnUiThread(() -> configureTransform(viewWidth, viewHeight));

            synchronized (cameraLock) {
                if (imageReader != null) {
                    try { imageReader.close(); } catch (Throwable ignored) {}
                }
                imageReader = ImageReader.newInstance(
                        previewSize.getWidth(),
                        previewSize.getHeight(),
                        ImageFormat.YUV_420_888,
                        2
                );
                imageReader.setOnImageAvailableListener(this::onCameraFrame, h);
            }

            cm.openCamera(cameraId, new CameraDevice.StateCallback() {
                @Override
                public void onOpened(CameraDevice camera) {
                    cameraOpening.set(false);
                    synchronized (cameraLock) {
                        if (!activityResumed || resultDelivered.get() || isFinishing()) {
                            try { camera.close(); } catch (Throwable ignored) {}
                            return;
                        }
                        cameraDevice = camera;
                    }
                    runOnUiThread(() -> startPreviewSessionOnUi());
                }

                @Override
                public void onDisconnected(CameraDevice camera) {
                    cameraOpening.set(false);
                    synchronized (cameraLock) {
                        try { camera.close(); } catch (Throwable ignored) {}
                        if (cameraDevice == camera) cameraDevice = null;
                    }
                }

                @Override
                public void onError(CameraDevice camera, int error) {
                    cameraOpening.set(false);
                    synchronized (cameraLock) {
                        try { camera.close(); } catch (Throwable ignored) {}
                        if (cameraDevice == camera) cameraDevice = null;
                    }
                    runOnUiThread(() -> {
                        if (!isFinishing()) {
                            Toast.makeText(QrScanActivity.this, "打开摄像头失败 (" + error + ")，可使用相册选图", Toast.LENGTH_SHORT).show();
                        }
                    });
                }
            }, h);
        } catch (Throwable t) {
            cameraOpening.set(false);
            runOnUiThread(() -> {
                if (!isFinishing()) {
                    Toast.makeText(this, "相机初始化失败：" + t.getMessage() + "，可使用相册选图", Toast.LENGTH_LONG).show();
                }
            });
        }
    }

    private Size[] intersectSizes(Size[] a, Size[] b) {
        if (a == null || b == null) return new Size[0];
        ArrayList<Size> out = new ArrayList<>();
        for (Size sa : a) {
            for (Size sb : b) {
                if (sa.getWidth() == sb.getWidth() && sa.getHeight() == sb.getHeight()) {
                    out.add(sa);
                    break;
                }
            }
        }
        return out.toArray(new Size[0]);
    }

    private Size pickOptimalSize(Size[] choices, int targetW, int targetH) {
        if (choices == null || choices.length == 0) return new Size(targetW, targetH);
        Size best = null;
        long bestScore = Long.MAX_VALUE;
        Size smallest = choices[0];
        long smallestArea = (long) smallest.getWidth() * smallest.getHeight();
        for (Size s : choices) {
            int w = s.getWidth();
            int h = s.getHeight();
            long area = (long) w * h;
            if (area > 0 && area < smallestArea) {
                smallestArea = area;
                smallest = s;
            }
            if (w < 480 || h < 360 || w > 1920 || h > 1440) continue;
            long score = Math.abs(w - targetW) + Math.abs(h - targetH);
            if (score < bestScore) {
                bestScore = score;
                best = s;
            }
        }
        return best != null ? best : smallest;
    }

    private void configureTransform(int viewW, int viewH) {
        try {
            if (textureView == null || previewSize == null || viewW <= 0 || viewH <= 0) return;
            float bufW = previewSize.getHeight();
            float bufH = previewSize.getWidth();
            if (bufW <= 0 || bufH <= 0) return;
            float scaleX = viewW / bufW;
            float scaleY = viewH / bufH;
            float scale = Math.max(scaleX, scaleY);
            float scaledW = bufW * scale;
            float scaledH = bufH * scale;
            Matrix m = new Matrix();
            m.setScale(scaledW / viewW, scaledH / viewH, viewW / 2f, viewH / 2f);
            textureView.setTransform(m);
        } catch (Throwable ignored) {}
    }

    private void startPreviewSessionOnUi() {
        if (!activityResumed || resultDelivered.get() || isFinishing() || textureView == null) return;
        SurfaceTexture st = textureView.getSurfaceTexture();
        if (st == null) return;
        final Handler h = bgHandler;
        if (h == null) return;

        synchronized (cameraLock) {
            if (cameraDevice == null || imageReader == null) return;
            try {
                st.setDefaultBufferSize(previewSize.getWidth(), previewSize.getHeight());
                if (previewSurface != null) {
                    try { previewSurface.release(); } catch (Throwable ignored) {}
                }
                previewSurface = new Surface(st);
                Surface readerSurface = imageReader.getSurface();

                previewBuilder = cameraDevice.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW);
                previewBuilder.addTarget(previewSurface);
                previewBuilder.addTarget(readerSurface);
                if (continuousAfSupported) {
                    previewBuilder.set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE);
                }
                previewBuilder.set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_ON);

                final CameraDevice dev = cameraDevice;
                dev.createCaptureSession(
                        Arrays.asList(previewSurface, readerSurface),
                        new CameraCaptureSession.StateCallback() {
                            @Override
                            public void onConfigured(CameraCaptureSession session) {
                                synchronized (cameraLock) {
                                    if (cameraDevice == null || cameraDevice != dev || !activityResumed || resultDelivered.get()) {
                                        try { session.close(); } catch (Throwable ignored) {}
                                        return;
                                    }
                                    captureSession = session;
                                    try {
                                        Handler curH = bgHandler;
                                        if (curH != null && previewBuilder != null) {
                                            captureSession.setRepeatingRequest(previewBuilder.build(), null, curH);
                                        }
                                    } catch (Throwable ignored) {}
                                }
                            }

                            @Override
                            public void onConfigureFailed(CameraCaptureSession session) {
                                if (!retriedSafe640 && activityResumed && !isFinishing()) {
                                    retriedSafe640 = true;
                                    runOnUiThread(() -> {
                                        closeCamera();
                                        if (textureView != null && textureView.isAvailable()) {
                                            openCamera(textureView.getWidth(), textureView.getHeight());
                                        }
                                    });
                                } else {
                                    runOnUiThread(() -> {
                                        if (!isFinishing()) {
                                            Toast.makeText(QrScanActivity.this, "相机预览配置失败，请点击「从相册选图」识别二维码", Toast.LENGTH_LONG).show();
                                        }
                                    });
                                }
                            }
                        },
                        h
                );
            } catch (Throwable t) {
                runOnUiThread(() -> {
                    if (!isFinishing()) {
                        Toast.makeText(QrScanActivity.this, "预览启动失败，可使用相册选图识别", Toast.LENGTH_SHORT).show();
                    }
                });
            }
        }
    }

    private void toggleTorch() {
        synchronized (cameraLock) {
            if (!flashAvailable || captureSession == null || previewBuilder == null || bgHandler == null) return;
            torchOn = !torchOn;
            try {
                previewBuilder.set(
                        CaptureRequest.FLASH_MODE,
                        torchOn ? CaptureRequest.FLASH_MODE_TORCH : CaptureRequest.FLASH_MODE_OFF
                );
                captureSession.setRepeatingRequest(previewBuilder.build(), null, bgHandler);
                if (btnTorch != null) btnTorch.setText(torchOn ? "🔦 关闭照明" : "🔦 开启照明");
            } catch (Throwable ignored) {}
        }
    }

    private void closeCamera() {
        cameraOpening.set(false);
        synchronized (cameraLock) {
            try {
                if (captureSession != null) {
                    captureSession.close();
                    captureSession = null;
                }
            } catch (Throwable ignored) {}
            try {
                if (cameraDevice != null) {
                    cameraDevice.close();
                    cameraDevice = null;
                }
            } catch (Throwable ignored) {}
            try {
                if (imageReader != null) {
                    imageReader.close();
                    imageReader = null;
                }
            } catch (Throwable ignored) {}
            try {
                if (previewSurface != null) {
                    previewSurface.release();
                    previewSurface = null;
                }
            } catch (Throwable ignored) {}
            previewBuilder = null;
        }
    }

    private void onCameraFrame(ImageReader reader) {
        Image image = null;
        try {
            image = reader.acquireLatestImage();
            if (image == null || resultDelivered.get() || !activityResumed) return;
            long now = System.currentTimeMillis();
            if (now - lastDecodeAtMs < 120 || !decodingFrame.compareAndSet(false, true)) {
                return;
            }
            lastDecodeAtMs = now;
            try {
                int w = image.getWidth();
                int h = image.getHeight();
                if (w <= 0 || h <= 0 || w > 2560 || h > 2560) return;
                Image.Plane[] planes = image.getPlanes();
                if (planes == null || planes.length == 0) return;
                Image.Plane yPlane = planes[0];
                ByteBuffer buf = yPlane.getBuffer();
                if (buf == null) return;
                buf.rewind();
                int rowStride = yPlane.getRowStride();
                int pixelStride = yPlane.getPixelStride();
                if (rowStride <= 0 || pixelStride <= 0) return;

                int needed = w * h;
                if (yDataBuf == null || yDataBuf.length != needed) {
                    yDataBuf = new byte[needed];
                }
                if (rowStride == w && pixelStride == 1) {
                    buf.get(yDataBuf, 0, Math.min(buf.remaining(), needed));
                } else {
                    if (rowScratchBuf == null || rowScratchBuf.length < rowStride) {
                        rowScratchBuf = new byte[rowStride];
                    }
                    for (int row = 0; row < h; row++) {
                        int rem = buf.remaining();
                        int len = Math.min(rowStride, rem);
                        if (len <= 0) break;
                        buf.get(rowScratchBuf, 0, len);
                        if (pixelStride == 1) {
                            System.arraycopy(rowScratchBuf, 0, yDataBuf, row * w, Math.min(w, len));
                        } else {
                            for (int col = 0; col < w; col++) {
                                int srcIdx = col * pixelStride;
                                yDataBuf[row * w + col] = srcIdx < len ? rowScratchBuf[srcIdx] : 0;
                            }
                        }
                    }
                }

                // Crop generous center square (80% of min side) for fast, accurate QR decoding
                int crop = (int) (Math.min(w, h) * 0.80f);
                String decoded = null;
                if (crop >= 64) {
                    int left = Math.max(0, (w - crop) / 2);
                    int top = Math.max(0, (h - crop) / 2);
                    if (left + crop <= w && top + crop <= h) {
                        LuminanceSource src = new PlanarYUVLuminanceSource(yDataBuf, w, h, left, top, crop, crop, false);
                        decoded = decodeLuminance(src);
                    }
                }
                if (decoded == null) {
                    LuminanceSource fullSrc = new PlanarYUVLuminanceSource(yDataBuf, w, h, 0, 0, w, h, false);
                    decoded = decodeLuminance(fullSrc);
                }
                if (decoded != null && !decoded.isEmpty()) {
                    deliverSuccess(decoded);
                }
            } finally {
                decodingFrame.set(false);
            }
        } catch (Throwable ignored) {
        } finally {
            if (image != null) {
                try { image.close(); } catch (Throwable ignored) {}
            }
        }
    }

    private String decodeLuminance(LuminanceSource src) {
        if (qrReader == null || src == null) return null;
        try {
            Result r = qrReader.decodeWithState(new BinaryBitmap(new HybridBinarizer(src)));
            if (r != null && r.getText() != null) return r.getText();
        } catch (NotFoundException ignored) {
        } catch (Throwable ignored) {
        } finally {
            try { qrReader.reset(); } catch (Throwable ignored) {}
        }
        try {
            Result r = qrReader.decodeWithState(new BinaryBitmap(new GlobalHistogramBinarizer(src)));
            if (r != null && r.getText() != null) return r.getText();
        } catch (NotFoundException ignored) {
        } catch (Throwable ignored) {
        } finally {
            try { qrReader.reset(); } catch (Throwable ignored) {}
        }
        return null;
    }

    private void openGalleryPicker() {
        try {
            Intent i = new Intent(Intent.ACTION_GET_CONTENT);
            i.addCategory(Intent.CATEGORY_OPENABLE);
            i.setType("image/*");
            startActivityForResult(Intent.createChooser(i, "选择包含二维码的图片"), REQ_GALLERY_IMG);
        } catch (Throwable e) {
            Toast.makeText(this, "无法打开相册", Toast.LENGTH_SHORT).show();
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_GALLERY_IMG && resultCode == RESULT_OK && data != null && data.getData() != null) {
            Uri uri = data.getData();
            new Thread(() -> decodeFromGalleryUri(uri), "ag-qr-gallery").start();
        }
    }

    private void decodeFromGalleryUri(Uri uri) {
        try {
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            try (InputStream is = getContentResolver().openInputStream(uri)) {
                BitmapFactory.decodeStream(is, null, bounds);
            }
            int maxDim = Math.max(bounds.outWidth, bounds.outHeight);
            int sample = 1;
            while (maxDim / sample > 1800) sample *= 2;

            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inSampleSize = sample;
            opts.inPreferredConfig = Bitmap.Config.ARGB_8888;
            Bitmap bmp;
            try (InputStream is = getContentResolver().openInputStream(uri)) {
                bmp = BitmapFactory.decodeStream(is, null, opts);
            }
            if (bmp == null) throw new RuntimeException("无法读取图片");

            int w = bmp.getWidth();
            int h = bmp.getHeight();
            int[] pixels = new int[w * h];
            bmp.getPixels(pixels, 0, w, 0, 0, w, h);
            bmp.recycle();

            MultiFormatReader localReader = buildQrReader();
            RGBLuminanceSource src = new RGBLuminanceSource(w, h, pixels);
            String found = null;
            try {
                Result r = localReader.decodeWithState(new BinaryBitmap(new HybridBinarizer(src)));
                if (r != null) found = r.getText();
            } catch (Throwable ignored) {
            } finally {
                try { localReader.reset(); } catch (Throwable ignored) {}
            }
            if (found == null) {
                try {
                    Result r = localReader.decodeWithState(new BinaryBitmap(new GlobalHistogramBinarizer(src)));
                    if (r != null) found = r.getText();
                } catch (Throwable ignored) {
                } finally {
                    try { localReader.reset(); } catch (Throwable ignored) {}
                }
            }
            if (found != null && !found.isEmpty()) {
                deliverSuccess(found);
            } else {
                runOnUiThread(() -> Toast.makeText(this, "未在图片中识别到二维码，请换一张清晰截图", Toast.LENGTH_LONG).show());
            }
        } catch (Throwable e) {
            runOnUiThread(() -> Toast.makeText(this, "识别图片失败：" + e.getMessage(), Toast.LENGTH_SHORT).show());
        }
    }

    private void deliverSuccess(String text) {
        if (!resultDelivered.compareAndSet(false, true)) return;
        try {
            Vibrator v = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
            if (v != null && v.hasVibrator()) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    v.vibrate(VibrationEffect.createOneShot(45, VibrationEffect.DEFAULT_AMPLITUDE));
                } else {
                    //noinspection deprecation
                    v.vibrate(45);
                }
            }
        } catch (Throwable ignored) {}

        runOnUiThread(() -> {
            try {
                closeCamera();
                Intent res = new Intent();
                res.putExtra(EXTRA_QR_RESULT, text);
                res.putExtra(EXTRA_SCAN_PURPOSE, getIntent() != null ? getIntent().getStringExtra(EXTRA_SCAN_PURPOSE) : "pair");
                setResult(RESULT_OK, res);
                finish();
            } catch (Throwable ignored) {
                finish();
            }
        });
    }

    /**
     * Pure 4-slab dark vignette + glowing corner brackets + animated laser scan line.
     * Uses ZERO PorterDuff.Mode.CLEAR and ZERO LAYER_TYPE_HARDWARE (100% crash-free on all OEM GPUs).
     */
    private static final class ScanOverlayView extends View {
        private final Paint maskPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint borderPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint cornerPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint laserPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final RectF box = new RectF();
        private float laserRatio = 0f;
        private long lastTick = 0L;
        private float cachedShaderLeft = -1f;
        private float cachedShaderRight = -1f;

        ScanOverlayView(Context ctx) {
            super(ctx);
            float dp = ctx.getResources().getDisplayMetrics().density;
            maskPaint.setColor(Color.parseColor("#99000000"));
            maskPaint.setStyle(Paint.Style.FILL);
            borderPaint.setStyle(Paint.Style.STROKE);
            borderPaint.setStrokeWidth(1.2f * dp);
            borderPaint.setColor(Color.parseColor("#55ffffff"));
            cornerPaint.setStyle(Paint.Style.STROKE);
            cornerPaint.setStrokeWidth(3.5f * dp);
            cornerPaint.setStrokeCap(Paint.Cap.ROUND);
            cornerPaint.setColor(Color.parseColor("#818cf8"));
            laserPaint.setStyle(Paint.Style.FILL);
        }

        @Override
        protected void onDraw(Canvas c) {
            super.onDraw(c);
            int w = getWidth();
            int h = getHeight();
            float dp = getResources().getDisplayMetrics().density;
            float size = Math.min(w, h) * 0.68f;
            if (w <= 0 || h <= 0 || size <= 48 * dp) return;

            float left = (w - size) / 2f;
            float top = Math.max(0f, (h - size) / 2f - (24 * dp));
            box.set(left, top, left + size, top + size);

            // 4-slab dark vignette (no PorterDuff.CLEAR / offscreen hardware buffer needed!)
            c.drawRect(0f, 0f, w, box.top, maskPaint);
            c.drawRect(0f, box.bottom, w, h, maskPaint);
            c.drawRect(0f, box.top, box.left, box.bottom, maskPaint);
            c.drawRect(box.right, box.top, w, box.bottom, maskPaint);
            c.drawRect(box, borderPaint);

            // Corner L-brackets
            float len = 24 * dp;
            c.drawLine(box.left, box.top + len, box.left, box.top, cornerPaint);
            c.drawLine(box.left, box.top, box.left + len, box.top, cornerPaint);
            c.drawLine(box.right - len, box.top, box.right, box.top, cornerPaint);
            c.drawLine(box.right, box.top, box.right, box.top + len, cornerPaint);
            c.drawLine(box.left, box.bottom - len, box.left, box.bottom, cornerPaint);
            c.drawLine(box.left, box.bottom, box.left + len, box.bottom, cornerPaint);
            c.drawLine(box.right - len, box.bottom, box.right, box.bottom, cornerPaint);
            c.drawLine(box.right, box.bottom, box.right, box.bottom - len, cornerPaint);

            // Animated laser scan line (cached horizontal LinearGradient)
            long now = System.currentTimeMillis();
            if (lastTick == 0L) lastTick = now;
            laserRatio += (now - lastTick) / 2100f;
            lastTick = now;
            if (laserRatio > 1f) laserRatio -= 1f;
            float y = box.top + 10 * dp + laserRatio * (size - 20 * dp);
            float sx0 = box.left + 12 * dp;
            float sx1 = box.right - 12 * dp;
            if (sx1 > sx0 + 4f) {
                if (cachedShaderLeft != sx0 || cachedShaderRight != sx1) {
                    cachedShaderLeft = sx0;
                    cachedShaderRight = sx1;
                    laserPaint.setShader(new LinearGradient(
                            sx0, 0f, sx1, 0f,
                            new int[]{Color.TRANSPARENT, Color.parseColor("#cc38bdf8"), Color.parseColor("#ff818cf8"), Color.TRANSPARENT},
                            null, Shader.TileMode.CLAMP
                    ));
                }
                c.drawRect(sx0, y - 1.5f * dp, sx1, y + 1.5f * dp, laserPaint);
            }
            postInvalidateOnAnimation();
        }
    }
}
