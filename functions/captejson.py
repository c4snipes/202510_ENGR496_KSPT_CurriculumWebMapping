import json
import re
import sys

import pdfplumber


def extract_capte_standards_v2(pdf_path, output_json_path):
    standards_data = {}
    standard_pattern = re.compile(r"^\s*(?P<code>\d+[A-Z]+[\w\.]*)\s+(?P<text>.*)")
    bullet_pattern = re.compile(r"^\s*[•\-\–o]\s+(?P<item_text>.*)")

    current_code = None
    current_preamble = []
    current_list_items = []
    is_collecting_bullets = False

    def save_standard(code, preamble_lines, list_items):
        full_preamble = " ".join(preamble_lines).strip()

        if not list_items:
            standards_data[code] = {
                "objective_text": full_preamble,
                "objective_code": code,
            }
        else:
            for i, item in enumerate(list_items, 1):
                sub_code = f"{code}.{i:02d}"
                combined_text = f"{full_preamble} {item}"
                standards_data[sub_code] = {
                    "objective_text": combined_text,
                    "objective_code": sub_code,
                }

    with pdfplumber.open(pdf_path) as pdf:
        for page in pdf.pages:
            text = page.extract_text()
            if not text:
                continue

            lines = text.split("\n")
            for line in lines:
                std_match = standard_pattern.match(line)
                bullet_match = bullet_pattern.match(line)

                if std_match:
                    if current_code:
                        save_standard(current_code, current_preamble, current_list_items)

                    current_code = std_match.group("code")
                    initial_text = std_match.group("text").strip()
                    current_preamble = [initial_text] if initial_text else []
                    current_list_items = []
                    is_collecting_bullets = False
                elif bullet_match and current_code:
                    is_collecting_bullets = True
                    current_list_items.append(bullet_match.group("item_text").strip())
                elif current_code:
                    clean_line = line.strip()
                    if clean_line:
                        if is_collecting_bullets:
                            if current_list_items:
                                current_list_items[-1] += " " + clean_line
                        else:
                            current_preamble.append(clean_line)

    if current_code:
        save_standard(current_code, current_preamble, current_list_items)

    with open(output_json_path, "w", encoding="utf-8") as json_file:
        json.dump(standards_data, json_file, indent=4, ensure_ascii=False)


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("Usage: python3 captejson.py <input_pdf> <output_json>")
    extract_capte_standards_v2(sys.argv[1], sys.argv[2])
