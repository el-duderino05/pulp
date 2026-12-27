// SPDX-License-Identifier: MPL-2.0
/** True inside Pulp's Android app. The Android WebView always names Android in its user agent. */
export const isAndroid = (): boolean => /Android/i.test(navigator.userAgent);

// The key that ends an accent does that and nothing more. 229: WebKit's last one.
export const endsAccent = (e: KeyboardEvent) => e.isComposing || e.keyCode === 229;
