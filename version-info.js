// ★ バージョン情報（このファイルだけで管理）
const APP_VERSION = "0.04.86";
// ★【0.04.03】いま配っている Android アプリ（apk/susuruanki.apk）の版。APK を作り直して入れ替えたときだけ上げる（アプリの中で「新しいアプリがあります」と出す）
const ANDROID_APK_VERSION = "0.04.79";
// ★【0.04.45】いま配っている iOS アプリ（apk/susuruanki-ios.ipa。SideStore で入れる自分用）の版。ios-ipa.yml が上げる
// ★【0.04.80】手で上げないこと（.ipa の中の版とずれると、iOS のアプリが「新しい版があります」と出し続ける）。APP_VERSION を上げるときもこの行はそのまま
const IOS_APP_VERSION = "0.04.80";
const APP_NAME = "すするanki";
