package com.yangzheyuan.dailyschedule;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;
import com.yangzheyuan.dailyschedule.context.ContextExecutionPlugin;
import com.yangzheyuan.dailyschedule.health.HealthSummaryPlugin;
import com.yangzheyuan.dailyschedule.intake.IntakeSharePlugin;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // 本地插件：把备份写进公共「下载」目录（WebView 的 a download 不落地，见 SaveFilePlugin 注释）
        registerPlugin(SaveFilePlugin.class);
        registerPlugin(IntakeSharePlugin.class);
        registerPlugin(ContextExecutionPlugin.class);
        registerPlugin(HealthSummaryPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
