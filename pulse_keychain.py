"""macOS user Keychain. Only access Pulse's own local generic password."""
import ctypes as c
import re
import subprocess
import sys
from contextlib import ExitStack

SERVICE = "org.englishwithantony.pulse.written.openai.v1"
ACCOUNT = "English with Antony"
NOT_FOUND = -25300

def valid(value):
    return isinstance(value, str) and bool(re.fullmatch(r"sk-[A-Za-z0-9_-]{16,512}", value))

class KeychainError(Exception):
    pass

def operate(action, secret=None):
    if sys.platform != "darwin" or action not in ("read", "add", "replace", "remove"):
        raise KeychainError()
    if action in ("add", "replace") and not valid(secret):
        raise KeychainError()
    cf = c.CDLL("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation")
    sec = c.CDLL("/System/Library/Frameworks/Security.framework/Security")
    ptr, index, status = c.c_void_p, c.c_long, c.c_int32
    def bind(lib, name, result, *args):
        fn = getattr(lib, name)
        fn.argtypes, fn.restype = args, result
        return fn
    release = bind(cf, "CFRelease", None, ptr)
    string = bind(cf, "CFStringCreateWithCString", ptr, ptr, c.c_char_p, c.c_uint32)
    data = bind(cf, "CFDataCreate", ptr, ptr, c.c_char_p, index)
    size = bind(cf, "CFDataGetLength", index, ptr)
    bytes_ptr = bind(cf, "CFDataGetBytePtr", ptr, ptr)
    create = bind(cf, "CFDictionaryCreateMutable", ptr, ptr, index, ptr, ptr)
    put = bind(cf, "CFDictionarySetValue", None, ptr, ptr, ptr)
    def symbol(name):
        return ptr.in_dll(sec, "kSec" + name).value
    with ExitStack() as stack:
        def owned(value):
            if not value:
                raise KeychainError()
            stack.callback(release, value)
            return value
        def text(s):
            return owned(string(None, s.encode("utf8"), 0x08000100))
        def dictionary():
            return owned(create(None, 0,
                c.addressof(c.c_byte.in_dll(cf, "kCFTypeDictionaryKeyCallBacks")),
                c.addressof(c.c_byte.in_dll(cf, "kCFTypeDictionaryValueCallBacks"))))
        q = dictionary()
        put(q, symbol("Class"), symbol("ClassGenericPassword"))
        put(q, symbol("AttrService"), text(SERVICE))
        put(q, symbol("AttrAccount"), text(ACCOUNT))
        if action == "read":
            put(q, symbol("ReturnData"), ptr.in_dll(cf,"kCFBooleanTrue").value)
            put(q, symbol("MatchLimit"), symbol("MatchLimitOne"))
            out = ptr()
            code = bind(sec,"SecItemCopyMatching",status,ptr,c.POINTER(ptr))(q,c.byref(out))
            if code == NOT_FOUND:
                return None
            if code:
                raise KeychainError(code)
            raw = owned(out.value)
            n = size(raw)
            if not 0 < n < 1024:
                raise KeychainError()
            return c.string_at(bytes_ptr(raw), n).decode("ascii")
        if action == "remove":
            code = bind(sec,"SecItemDelete",status,ptr)(q)
        else:
            raw = secret.encode("ascii")
            attrs = q if action == "add" else dictionary()
            put(attrs, symbol("ValueData"), owned(data(None, raw, len(raw))))
            if action == "add":
                put(q, symbol("AttrLabel"), text("English with Antony - OpenAI API"))
                code = bind(sec,"SecItemAdd",status,ptr,ptr)(q,None)
            else:
                code = bind(sec,"SecItemUpdate",status,ptr,ptr)(q,attrs)
        if code:
            raise KeychainError(code)

def dialog(script):
    result = subprocess.run(["/usr/bin/osascript","-e",script], stdin=subprocess.DEVNULL,
                            stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,check=False)
    if result.returncode:
        return None
    return result.stdout.decode("utf8").strip()

def setup():
    old = operate("read")
    if old is not None:
        choice = dialog('button returned of (display dialog "У Пульса уже есть ключ OpenAI в Связке ключей этого Mac." with title "English with Antony" buttons {"Удалить", "Заменить", "Оставить"} default button "Оставить")')
        if choice == "Удалить":
            answer = dialog('button returned of (display dialog "Удалить только ключ Пульса с этого Mac? Запись в Паролях и ключ в OpenAI останутся." with title "English with Antony" buttons {"Отмена", "Удалить"} default button "Отмена" cancel button "Отмена")')
            if answer == "Удалить":
                operate("remove")
                print("Ключ Пульса удалён из Связки ключей. Перезапустите программу.")
            else:
                print("Ключ оставлен без изменений.")
            return
        if choice != "Заменить":
            print("Ключ оставлен без изменений.")
            return
    while True:
        value = dialog('text returned of (display dialog "Скопируйте существующий API-ключ из приложения «Пароли» и вставьте сюда (⌘V) без кавычек. Сохранить его в Связке ключей этого Mac для запуска Пульса?" default answer "" with title "English with Antony" buttons {"Отмена", "Сохранить"} default button "Сохранить" cancel button "Отмена" with hidden answer)')
        if value is None:
            print("Ввод отменён. Ключ не изменён. Для настройки заново откройте Update.command.")
            return
        if valid(value):
            break
        if dialog('button returned of (display dialog "Нужен полный секретный ключ OpenAI, начинающийся с sk-, без кавычек и пробелов." buttons {"Отмена","Повторить"} default button "Повторить" cancel button "Отмена")') != "Повторить":
            print("Ключ не изменён.")
            return
    operate("add" if old is None else "replace", value)
    if operate("read") != value:
        raise KeychainError()
    print("Ключ сохранён в Связке ключей Mac. Чтение проверено локально.")

if __name__ == "__main__":
    try:
        if sys.argv[1:] != ["setup"] or sys.platform != "darwin":
            sys.exit("Настройка доступна на Mac через Update.command.")
        setup()
    except (Exception, KeyboardInterrupt):
        sys.exit("Не удалось подтвердить доступ к Связке ключей. Проверьте, что она разблокирована, и снова откройте Update.command. Пульс можно запустить и без API.")
