package com.yangzheyuan.dailyschedule.health;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** D 模块健康平台入口。原始健康数据不得通过该桥接返回给 Web 层。 */
@CapacitorPlugin(name = "IntelliPathHealth")
public class HealthSummaryPlugin extends Plugin {
    @PluginMethod
    public void getAvailability(PluginCall call) {
        JSObject result = new JSObject();
        result.put("available", false);
        result.put("reason", "health_provider_not_connected");
        call.resolve(result);
    }
}
