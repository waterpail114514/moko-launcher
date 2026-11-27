"""Apply the hand-authored eye paths to the saved v10 vector master."""
from __future__ import annotations

from copy import deepcopy
import hashlib
import json
from pathlib import Path
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parent.parent
NS = 'http://www.w3.org/2000/svg'
ET.register_namespace('', NS)

source = ROOT / 'assets/branding/moko-launcher-logo-v10-vector.svg'
eyes = ROOT / 'assets/branding/source/eyes-v11.svg'
output = ROOT / 'assets/branding/moko-launcher-logo-v11-eyes.svg'

# Read Unicode explicitly for the earlier master's nonstandard utf8 declaration.
root = ET.fromstring(source.read_text(encoding='utf-8'))
refinement = ET.parse(eyes).getroot()
defs = root.find(f'{{{NS}}}defs')
for definition in refinement.find(f'{{{NS}}}defs'):
    defs.append(deepcopy(definition))
root.append(deepcopy(refinement.find(f'{{{NS}}}g')))
root.find(f'{{{NS}}}desc').text += ' Eye shapes, iris rims, pupils, and highlights are hand-refined continuous curves.'
ET.indent(root, space='  ')
ET.ElementTree(root).write(output, encoding='utf-8', xml_declaration=True)
print(json.dumps({'svg': str(output), 'sha256': hashlib.sha256(output.read_bytes()).hexdigest(), 'handAuthoredPaths': len(list(refinement.iter(f'{{{NS}}}path'))), 'bytes': output.stat().st_size}))
