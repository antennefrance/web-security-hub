// Official release assets. Update URL, byte length and SHA-256 together after verification.
export const ZAP_RUNTIME = {
  "zap": {
    "url": "https://github.com/zaproxy/zaproxy/releases/download/v2.17.1/ZAP_2.17.1_Crossplatform.zip",
    "sha256": "128968bed4afebc7bc4d6170d34d31927f69e2b52913b164450c8567eef7100e",
    "bytes": 304366443,
    "name": "ZAP_2.17.1_Crossplatform.zip"
  },
  "java": {
    "darwin-arm64": {
      "url": "https://github.com/adoptium/temurin17-binaries/releases/download/jdk-17.0.21.1%2B2/OpenJDK17U-jre_aarch64_mac_hotspot_17.0.21.1_2.tar.gz",
      "sha256": "398046289ca1acef2d3800d74c55a31f08b2fee32a17ee7c1c4e4ad7489f8311",
      "bytes": 42828495,
      "name": "OpenJDK17U-jre_aarch64_mac_hotspot_17.0.21.1_2.tar.gz"
    },
    "darwin-x64": {
      "url": "https://github.com/adoptium/temurin17-binaries/releases/download/jdk-17.0.21.1%2B2/OpenJDK17U-jre_x64_mac_hotspot_17.0.21.1_2.tar.gz",
      "sha256": "5b92ba9954ca63470e896cb50acd17c94dc95d03208803617d04dc53ea2c845b",
      "bytes": 37728126,
      "name": "OpenJDK17U-jre_x64_mac_hotspot_17.0.21.1_2.tar.gz"
    },
    "win32-x64": {
      "url": "https://github.com/adoptium/temurin17-binaries/releases/download/jdk-17.0.21.1%2B2/OpenJDK17U-jre_x64_windows_hotspot_17.0.21.1_2.zip",
      "sha256": "739d8f2fd286dc2736d55cc8c9260980baefd275ad48cda242335bb0f08e0795",
      "bytes": 43874958,
      "name": "OpenJDK17U-jre_x64_windows_hotspot_17.0.21.1_2.zip"
    }
  }
} as const;
export const ZAP_RUNTIME_VERSION = "zap-2.17.1-temurin-17.0.21.1-2";
