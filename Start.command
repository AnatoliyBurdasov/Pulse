#!/bin/sh

pulse_start_error() {
    printf '\n%s\n' "$1" >&2
    if [ -t 0 ]
    then
        printf 'Нажмите Enter, чтобы закрыть окно. '
        read -r pulse_reply
    fi
    exit 1
}

cd -P "$(dirname "$0")" || pulse_start_error 'Не удалось открыть папку программы.'
[ -f server.py ] || pulse_start_error 'Распакуйте архив целиком. Файл server.py должен быть рядом со Start.command.'

PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
export PATH
for pulse_python in /opt/homebrew/bin/python3 /usr/local/bin/python3 python3
do
    if "$pulse_python" -c 'import sqlite3, sys; sys.exit(sys.version_info < (3, 10))' >/dev/null 2>&1
    then
        trap "exit 0" INT
        if [ "${1:-}" = "--check" ]; then
            "$pulse_python" check_remote.py --provider "${2:-cloudflare}"
            exit $?
        fi
        if [ "${1:-}" = "--ai-status" ]; then
            "$pulse_python" check_ai.py --status
            exit $?
        fi
        if [ "${1:-}" = "--check-ai" ]; then
            "$pulse_python" -B -m unittest discover -v || exit $?
            "$pulse_python" check_ai.py "${2:-qwen3:4b}"
            exit $?
        fi
        if [ "$(uname -s)" = Darwin ]; then
            if [ -d /Applications/Ollama.app ] || [ -d "$HOME/Applications/Ollama.app" ]; then
                open -gj -a Ollama || printf 'Откройте Ollama вручную для работы с ИИ.\n'
            else
                printf 'Для генерации с ИИ откройте Ollama-M4.html. Доступен генератор по правилам.\n'
            fi
        fi
        PULSE_MAC_KEYCHAIN=1 "$pulse_python" server.py --tunnel --open
        pulse_status=$?
        if [ "$pulse_status" -eq 0 ] || [ "$pulse_status" -eq 130 ]
        then
            exit 0
        fi
        pulse_start_error 'Проверьте сообщение выше. Возможно, «English with Antony» уже запущен.'
    fi
done

pulse_start_error 'Установите Python 3.10 или новее с https://www.python.org/downloads/ и повторите запуск.'
