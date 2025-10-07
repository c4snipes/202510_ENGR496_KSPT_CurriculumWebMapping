from langchain_text_splitters import RecursiveCharacterTextSplitter
# pip install -qU langchain-text-splitters is required to run this
with open("sample.txt") as f:
    text = f.read()

text_splitter = RecursiveCharacterTextSplitter(
    chunk_size = 100,
    chunk_overlap = 20,
    length_function = len,
    is_separator_regex = True,
)
text_splitted = text_splitter.create_documents([text])
for document in text_splitted:
    print(document)