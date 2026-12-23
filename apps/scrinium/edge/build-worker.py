"""Build the dedicated Access worker without committing deployment identifiers."""
from pathlib import Path
import os
import re
import sys
here = Path(__file__).resolve().parent
issuer = os.environ["SCRINIUM_ACCESS_ISSUER"]
assert re.fullmatch(r"https://[a-z0-9-]+\.cloudflareaccess\.com", issuer)
source = (here / "worker.mjs").read_text()
assert source.count("https://synthetic.cloudflareaccess.com") == 1
Path(sys.argv[1]).write_text(source.replace("https://synthetic.cloudflareaccess.com", issuer))
