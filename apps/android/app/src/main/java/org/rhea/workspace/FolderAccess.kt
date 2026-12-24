package org.rhea.workspace

/** A URI grant and a saved folder choice are different things; never claim either without verification. */
internal enum class FolderAccess(val message: String) {
    NONE("O Android não concedeu leitura nem gravação. Selecione a pasta e autorize o acesso."),
    READ_ONLY("A leitura foi autorizada, mas a gravação não. Autorize ambas para organizar a pasta."),
    WRITE_ONLY("A gravação foi autorizada, mas a leitura não. Autorize ambas para organizar a pasta."),
    NOT_PERSISTED("O acesso não pôde ser salvo pelo Android. Selecione novamente uma pasta que permita leitura e gravação."),
    NOT_SAVED("O acesso foi autorizado, mas não foi possível salvar a escolha da pasta. Tente novamente."),
    SAVED("Acesso de leitura e gravação autorizado e salvo. A pasta poderá ser usada novamente.");

    companion object {
        fun evaluate(read: Boolean, write: Boolean, persisted: Boolean, saved: Boolean): FolderAccess = when {
            !read && !write -> NONE
            !write -> READ_ONLY
            !read -> WRITE_ONLY
            !persisted -> NOT_PERSISTED
            !saved -> NOT_SAVED
            else -> SAVED
        }
    }
}
