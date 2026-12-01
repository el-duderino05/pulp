// SPDX-License-Identifier: MPL-2.0
/** True inside Pulp's Android app. The Android WebView always names Android in its user agent. */
export const isAndroid = (): boolean => /Android/i.test(navigator.userAgent);
