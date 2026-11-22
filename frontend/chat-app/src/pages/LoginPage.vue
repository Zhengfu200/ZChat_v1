<template>
  <q-layout>
    <q-page-container>
      <q-bar class="bg-primary">
        <q-btn dense flat :icon="matArrowBack" color="white" @click="back"/>
        <div class="text-weight-bold text-white">
          Login
        </div>
        <div v-if="backendUrl" class="col text-center text-weight-bold" style="color: white;">
          请登录/注册后继续使用
        </div>
      </q-bar>
      <q-page class="flex flex-center">
        <q-card style="width: 400px;">
          <q-card-section>
            <div class="text-h6">Login</div>
            <div v-if="!backendUrl" class="text-grey-8 q-mt-sm">当前为前端预览。连接聊天服务器后即可登录、注册和聊天。</div>
          </q-card-section>

          <q-card-section>
            <q-input rounded outlined v-model="username" label="Username" />
            <q-input style="padding-top: 10px;" rounded outlined v-model="password" label="Password" type="password" />
          </q-card-section>

          <q-card-actions>
            <q-btn label="Login" color="primary" :disable="!backendUrl" @click="login" />
            <q-btn flat label="Register" @click="goToRegister" />
          </q-card-actions>
        </q-card>
      </q-page>
    </q-page-container>
  </q-layout>
</template>

<script>
import { backendUrl } from 'src/backend';
import { matArrowBack } from '@quasar/extras/material-icons';
import axios from 'axios';

export default {
  data() {
    return {
      backendUrl,
      matArrowBack,
      username: '',
      password: '',
    };
  },
  methods: {
    login() {
      if (this.username && this.password) {
        axios.post(`${backendUrl}/login`, {
          username: this.username,
          password: this.password
        })
          .then(response => {
            // 登录成功，保存 token
            localStorage.setItem('token', response.data.token);
            this.$router.push('/'); // 重定向到主页
          })
          .catch(err => {
            this.$q.notify({
              color: 'negative',
              message: err.response?.data?.error || '登录失败，请检查服务器连接',
              icon: 'error'
            });
          });
      } else {
        this.$q.notify({
          color: 'warning',
          message: '请输入用户名和密码',
          icon: 'warning'
        });
      }
    },
    goToRegister() {
      this.$router.push('/register');
    },
    back(){
      this.$router.go(-1);
    }
  }
};
</script>
