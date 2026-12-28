package com.yangzheyuan.dailyschedule.context;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** C 模块原生统一入口。后续通知、围栏与组件能力继续在 context 包内扩展。 */
@CapacitorPlugin(name = "IntelliPathContext")
public class ContextExecutionPlugin extends Plugin {
    private String permissionState(String permission) {
        return ContextCompat.checkSelfPermission(getContext(), permission) == PackageManager.PERMISSION_GRANTED
                ? "granted"
                : "prompt";
    }

    @PluginMethod
    public void getPermissionState(PluginCall call) {
        JSObject result = new JSObject();
        String notification = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU
                ? "granted"
                : permissionState(Manifest.permission.POST_NOTIFICATIONS);
        result.put("notification", notification);
        String foreground = permissionState(Manifest.permission.ACCESS_FINE_LOCATION);
        result.put("foregroundLocation", foreground);
        String background = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q
                ? foreground
                : permissionState(Manifest.permission.ACCESS_BACKGROUND_LOCATION);
        result.put("backgroundLocation", background);
        call.resolve(result);
    }
}
