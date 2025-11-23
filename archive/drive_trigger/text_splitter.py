from langchain_text_splitters import RecursiveCharacterTextSplitter
import os
# pip install -qU langchain-text-splitters is required to run this
def split_text(text):
    if os.path.isfile(text):
        with open(text) as f:
            text = f.read()

    text_splitter = RecursiveCharacterTextSplitter(
        chunk_size = 100,
        chunk_overlap = 20,
        length_function = len,
        is_separator_regex = True
    )
    text_splitted = text_splitter.create_documents([text])
    return [doc.page_content for doc in text_splitted]
    '''
    for document in text_splitted:
        print(document.page_content)
'''