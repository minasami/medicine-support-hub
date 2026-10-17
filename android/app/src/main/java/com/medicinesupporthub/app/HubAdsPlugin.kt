package com.medicinesupporthub.app

import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.google.ads.mediation.admob.AdMobAdapter
import com.google.android.gms.ads.*
import com.google.android.ump.*
import com.revenuecat.purchases.Purchases
import com.revenuecat.purchases.PurchasesConfiguration
import com.revenuecat.purchases.admob.loadAndTrackAd

/** Native banners only: no URLs, keywords, patient data or user IDs cross this API. */
@CapacitorPlugin(name = "HubAds")
class HubAdsPlugin : Plugin() {
    private var wanted = false
    private var foreground = true
    private var destroyed = false
    private var consentStarted = false
    private var consentReady = false
    private var privacyOpen = false
    private var initializing = false
    private var initialized = false
    private var banner: AdView? = null
    private var holder: FrameLayout? = null
    private var originalBottom: Int? = null
    private val consent get() = UserMessagingPlatform.getConsentInformation(context)

    private fun status() = JSObject().put("privacyRequired",
        consent.privacyOptionsRequirementStatus == ConsentInformation.PrivacyOptionsRequirementStatus.REQUIRED)
    private fun publishStatus() { notifyListeners("status", status()) }

    @PluginMethod
    fun setVisible(call: PluginCall) {
        val visible = call.getBoolean("visible", false) == true
        activity.runOnUiThread {
            wanted = visible && BuildConfig.MSH_ADS_ENABLED
            if (!wanted) removeBanner()
            if (wanted && !consentStarted) {
                consentStarted = true
                consent.requestConsentInfoUpdate(activity, ConsentRequestParameters.Builder().build(), {
                    if (!destroyed) {
                        UserMessagingPlatform.loadAndShowConsentFormIfRequired(activity) { error ->
                            consentReady = error == null
                            publishStatus()
                            render()
                        }
                    }
                }, {
                    // Fail closed for this launch; never assume an error means consent.
                    consentReady = false
                    publishStatus()
                    removeBanner()
                })
            }
            render()
            call.resolve(status())
        }
    }

    @PluginMethod
    fun privacyOptions(call: PluginCall) {
        activity.runOnUiThread {
            if (!BuildConfig.MSH_ADS_ENABLED || privacyOpen ||
                consent.privacyOptionsRequirementStatus != ConsentInformation.PrivacyOptionsRequirementStatus.REQUIRED) {
                call.resolve(status())
                return@runOnUiThread
            }
            privacyOpen = true
            removeBanner()
            UserMessagingPlatform.showPrivacyOptionsForm(activity) { error ->
                privacyOpen = false
                consentReady = error == null
                publishStatus()
                render()
                if (error != null) call.reject("Privacy choices could not be updated. Please try again.")
                else call.resolve(status())
            }
        }
    }

    private fun allowed() = wanted && foreground && !destroyed && !privacyOpen &&
        consentReady && consent.canRequestAds()

    private fun render() {
        if (!allowed()) { removeBanner(); return }
        if (!initialized) {
            if (!initializing) {
                initializing = true
                MobileAds.setRequestConfiguration(RequestConfiguration.Builder()
                    .setMaxAdContentRating(RequestConfiguration.MAX_AD_CONTENT_RATING_G).build())
                MobileAds.initialize(context) {
                    activity.runOnUiThread {
                        initialized = true
                        initializing = false
                        render()
                    }
                }
            }
            return
        }
        if (BuildConfig.MSH_RC_ANDROID_KEY.isNotBlank() && !Purchases.isConfigured) {
            // After consent; anonymous SDK identity, no patient attributes.
            Purchases.configure(PurchasesConfiguration.Builder(context, BuildConfig.MSH_RC_ANDROID_KEY)
                .automaticDeviceIdentifierCollectionEnabled(false)
                .showInAppMessagesAutomatically(false)
                .build())
        }
        if (banner != null) return
        val web = bridge.webView
        // Reserve real native layout space; never cover the WebView's navigation.
        val webParams = web.layoutParams as? ViewGroup.MarginLayoutParams ?: return
        val width = (web.width / context.resources.displayMetrics.density).toInt()
        if (width < 320) return
        val size = AdSize.getCurrentOrientationAnchoredAdaptiveBannerAdSize(activity, width)
        val view = AdView(activity)
        view.adUnitId = BuildConfig.MSH_AD_UNIT_ID
        view.setAdSize(size)
        val container = FrameLayout(activity)
        container.visibility = View.GONE
        container.addView(view, FrameLayout.LayoutParams(size.getWidthInPixels(context),
            size.getHeightInPixels(context), Gravity.CENTER))
        activity.addContentView(container, FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, size.getHeightInPixels(context), Gravity.BOTTOM))
        banner = view
        holder = container
        view.adListener = object : AdListener() {
            override fun onAdLoaded() {
                if (banner !== view || !allowed()) { if (banner === view) removeBanner(); return }
                if (originalBottom == null) originalBottom = webParams.bottomMargin
                webParams.bottomMargin = originalBottom!! + size.getHeightInPixels(context)
                web.layoutParams = webParams
                container.visibility = View.VISIBLE
            }
            override fun onAdFailedToLoad(error: LoadAdError) {
                if (banner === view) removeBanner()
            }
        }
        // Non-personalized requests; no medical context or app account identifiers.
        val extras = Bundle().apply { putString("npa", "1") }
        val request = AdRequest.Builder().addNetworkExtrasBundle(AdMobAdapter::class.java, extras).build()
        if (BuildConfig.MSH_RC_ANDROID_KEY.isNotBlank()) {
            // Preserves our listeners; do not reassign them after this call.
            view.loadAndTrackAd(adRequest = request, placement = "public_info_banner")
        } else {
            // AdMob-only test builds; live mode cannot build without the key.
            view.loadAd(request)
        }
    }

    private fun removeBanner() {
        banner?.destroy()
        banner = null
        holder?.let { (it.parent as? ViewGroup)?.removeView(it) }
        holder = null
        originalBottom?.let { bottom ->
            val web = bridge.webView
            (web.layoutParams as? ViewGroup.MarginLayoutParams)?.let {
                it.bottomMargin = bottom
                web.layoutParams = it
            }
        }
        originalBottom = null
    }

    override fun handleOnPause() { foreground = false; removeBanner() }
    override fun handleOnResume() { foreground = true; render() }
    override fun handleOnDestroy() { destroyed = true; wanted = false; removeBanner() }
}
