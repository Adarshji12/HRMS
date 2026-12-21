package com.lrsservices.workforce;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(HtmlPrintPlugin.class); // app's own plugin: must be registered before the bridge starts
        super.onCreate(savedInstanceState);
    }
}
