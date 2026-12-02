import { initializeApp } from '@firebase/app'
import { getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut } from '@firebase/auth'

export function googleLogin(config,sessionChanged){
  const auth=getAuth(initializeApp(config))
  const provider=new GoogleAuthProvider()
  provider.setCustomParameters({prompt:'select_account'})
  onAuthStateChanged(auth,sessionChanged)
  return {
    signIn:()=>signInWithPopup(auth,provider),
    signOut:()=>signOut(auth)
  }
}
