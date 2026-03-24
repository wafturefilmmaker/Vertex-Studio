import os
import urllib.request

# Configuration - Official VS Code Marketplace CDN URLs
icon_dir = 'assets/icons'  # Relative to src/ folder if script is in src/ but better be explicit
# If script is in root (Downloads/vertex-studio-fixed10), then it's src/assets/icons
# Let's handle both
if os.path.exists('src'):
    icon_dir = 'src/assets/icons'

icons = {
    'python.png': 'https://ms-python.gallery.vsassets.io/_apis/public/gallery/publisher/ms-python/extension/python/latest/assetbyname/Microsoft.VisualStudio.Services.Icons.Default',
    'cpp.png': 'https://ms-vscode.gallery.vsassets.io/_apis/public/gallery/publisher/ms-vscode/extension/cpptools/latest/assetbyname/Microsoft.VisualStudio.Services.Icons.Default',
    'csharp.png': 'https://ms-dotnettools.gallery.vsassets.io/_apis/public/gallery/publisher/ms-dotnettools/extension/csharp/latest/assetbyname/Microsoft.VisualStudio.Services.Icons.Default',
    'copilot.png': 'https://github.gallery.vsassets.io/_apis/public/gallery/publisher/GitHub/extension/copilot/latest/assetbyname/Microsoft.VisualStudio.Services.Icons.Default',
    'docker.png': 'https://ms-azuretools.gallery.vsassets.io/_apis/public/gallery/publisher/ms-azuretools/extension/vscode-docker/latest/assetbyname/Microsoft.VisualStudio.Services.Icons.Default',
    'gitlens.png': 'https://eamodio.gallery.vsassets.io/_apis/public/gallery/publisher/eamodio/extension/gitlens/latest/assetbyname/Microsoft.VisualStudio.Services.Icons.Default',
    'prettier.png': 'https://esbenp.gallery.vsassets.io/_apis/public/gallery/publisher/esbenp/extension/prettier-vscode/latest/assetbyname/Microsoft.VisualStudio.Services.Icons.Default',
    'eslint.png': 'https://dbaeumer.gallery.vsassets.io/_apis/public/gallery/publisher/dbaeumer/extension/vscode-eslint/latest/assetbyname/Microsoft.VisualStudio.Services.Icons.Default'
}

# Note:
# The original add-on icons in Vertex Studio were pulled from official Marketplace CDNs.
# Newly added official catalog entries also ship with local SVG placeholders in src/assets/icons/
# so the UI keeps working even before this downloader is run again.

def setup():
    if not os.path.exists(icon_dir):
        os.makedirs(icon_dir, exist_ok=True)
        print(f"Created directory: {icon_dir}")

    opener = urllib.request.build_opener()
    opener.addheaders = [('User-Agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36')]
    urllib.request.install_opener(opener)

    for filename, url in icons.items():
        path = os.path.join(icon_dir, filename)
        try:
            print(f"Downloading {filename} from Marketplace CDN...")
            urllib.request.urlretrieve(url, path)
            # Size check
            if os.path.getsize(path) < 500:
                print(f"WARNING: {filename} might be corrupted (small size).")
            else:
                print(f"SUCCESS: {filename} saved.")
        except Exception as e:
            print(f"ERROR downloading {filename}: {e}")

if __name__ == "__main__":
    print("--- Vertex Studio Icon Downloader V2 ---")
    setup()
    print("\nProcess finished. Restart Vertex Studio to see new icons.")
    input("Press Enter to close...")
