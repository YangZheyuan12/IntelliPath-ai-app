package com.yangzheyuan.dailyschedule.intake;

import android.content.Intent;
import android.net.Uri;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** A 模块 Android 分享入口。骨架阶段只标准化系统传入内容，不做任务语义识别。 */
@CapacitorPlugin(name = "IntelliPathIntake")
public class IntakeSharePlugin extends Plugin {
    @PluginMethod
    public void getLaunchShare(PluginCall call) {
        Intent intent = getActivity().getIntent();
        JSObject result = new JSObject();
        boolean isShare = Intent.ACTION_SEND.equals(intent.getAction());
        result.put("available", isShare);
        if (!isShare) {
            call.resolve(result);
            return;
        }

        result.put("mimeType", intent.getType());
        CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        if (text != null) result.put("text", text.toString());
        Uri uri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
        if (uri != null) result.put("uri", uri.toString());
        call.resolve(result);
    }
}
