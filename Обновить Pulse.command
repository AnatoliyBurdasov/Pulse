#!/bin/sh
# Parse the whole function before Git can replace this launcher during an update.
pulse_update_main() {
    pulse_hold() {
        printf '\nОкно оставлено открытым. Прочитайте результат и закройте окно вручную.\n'
        if [ -t 0 ]; then
            while IFS= read -r pulse_reply; do :; done
        fi
    }
    if ! cd -P "$(dirname "$0")"; then
        printf 'Не удалось открыть папку Pulse. Проверьте её доступность и права Terminal.\n'
        pulse_hold
        exit 1
    fi
    if [ ! -f pulse_update.py ]; then
        printf 'Рядом не найден pulse_update.py. Нужен полный клон Pulse, а не один файл обновлятора.\n'
        pulse_hold
        exit 1
    fi
    PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:$PATH"
    export PATH
    pulse_python_found=0
    pulse_status=1
    for pulse_python in /opt/homebrew/bin/python3 /usr/local/bin/python3 python3
    do
        if "$pulse_python" -c 'import sqlite3, sys; sys.exit(sys.version_info < (3, 10))' >/dev/null 2>&1
        then
            pulse_python_found=1
            "$pulse_python" -B pulse_update.py
            pulse_status=$?
            break
        fi
    done
    if [ "$pulse_python_found" -eq 0 ]; then
        printf '\nНужен Python 3.10 или новее с SQLite. Установите его с python.org, как для Start.command.\n'
    fi
    pulse_hold
    exit "$pulse_status"
}
pulse_update_main
