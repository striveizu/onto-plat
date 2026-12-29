"""Create one new deployment's local credentials without printing them."""
from pathlib import Path
from secrets import token_hex
import os

path = Path('.env')
try:
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
except FileExistsError:
    print('.env already exists. Open the existing file to edit the model key or local port.')
else:
    with os.fdopen(descriptor, 'w', encoding='utf-8') as out:
        for name in ('MYSQL_PASSWORD', 'MYSQL_ROOT_PASSWORD', 'BANK_SECRET'):
            out.write(f'{name}={token_hex(32)}\n')
        out.write('BANK_DEEPSEEK_API_KEY=\nBANK_WEB_PORT=15174\n')
    print('Created .env. Fill BANK_DEEPSEEK_API_KEY with your own DeepSeek API key.')
